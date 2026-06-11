import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { serve } from '@hono/node-server'
import { WebSocketServer, WebSocket } from 'ws'
import { createDb, type DB } from '../src/db'
import { createApp } from '../src/app'
import { Hub } from '../src/realtime/hub'
import { makeEnvelope } from '../src/realtime/events'

let db: DB
let server: ReturnType<typeof serve>
let port: number
let boardId: number
let cardId: number
let workerId: number

const base = () => `http://127.0.0.1:${port}`

async function post(path: string, body?: any) {
  const res = await fetch(`${base()}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  })
  return res.json() as Promise<any>
}

function connect(): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`)
    ws.once('open', () => resolve(ws))
    ws.once('error', reject)
  })
}

function nextEvent(ws: WebSocket, type: string, timeoutMs = 2000): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMessage)
      reject(new Error(`timed out waiting for ${type}`))
    }, timeoutMs)
    function onMessage(data: any) {
      const msg = JSON.parse(String(data))
      if (msg.type === type) {
        clearTimeout(timer)
        ws.off('message', onMessage)
        resolve(msg)
      }
    }
    ws.on('message', onMessage)
  })
}

let rpcId = 0
async function callTool(name: string, args: any = {}) {
  const res = await fetch(`${base()}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0', id: ++rpcId, method: 'tools/call',
      params: { name, arguments: args },
    }),
  })
  expect(res.status).toBe(200)
  const text = await res.text()
  const data = text.includes('data: ')
    ? text.split('\n').filter((l) => l.startsWith('data: ')).map((l) => l.slice(6)).join('')
    : text
  return JSON.parse(data)
}

beforeAll(async () => {
  db = createDb(':memory:')
  const app = createApp(db)
  const wss = new WebSocketServer({ noServer: true })
  await new Promise<void>((resolve) => {
    server = serve(
      { fetch: app.fetch, port: 0, hostname: '127.0.0.1', websocket: { server: wss } },
      (info) => {
        port = info.port
        resolve()
      },
    )
  })
  const b = await post('/api/boards', { name: 'RT' })
  boardId = b.id
  const detail = await (await fetch(`${base()}/api/boards/${boardId}`)).json() as any
  const card = await post(`/api/boards/${boardId}/cards`, {
    title: 'Realtime card', columnId: detail.columns[0].id,
  })
  cardId = card.id
  const w = await post('/api/workers', { name: 'rt-worker', agent_type: 'opencode' })
  workerId = w.id
})

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

describe('websocket realtime', () => {
  it('accepts connections on /ws', async () => {
    const ws = await connect()
    expect(ws.readyState).toBe(WebSocket.OPEN)
    ws.close()
  })

  it('broadcasts REST writes to all connected clients', async () => {
    const a = await connect()
    const b = await connect()
    const events = Promise.all([nextEvent(a, 'CardUpdated'), nextEvent(b, 'CardUpdated')])
    await fetch(`${base()}/api/cards/${cardId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ goal: 'updated goal' }),
    })
    const [evA, evB] = await events
    expect(evA.payload.boardId).toBe(boardId)
    expect(evA.payload.card.id).toBe(cardId)
    expect(evB.payload.cardId ?? evB.payload.card.id).toBe(cardId)
    expect(evA.timestamp).toBeTruthy()
    a.close()
    b.close()
  })

  it('emits CardCreated on REST card creation', async () => {
    const ws = await connect()
    const detail = await (await fetch(`${base()}/api/boards/${boardId}`)).json() as any
    const ev = nextEvent(ws, 'CardCreated')
    await post(`/api/boards/${boardId}/cards`, { title: 'Second', columnId: detail.columns[0].id })
    const msg = await ev
    expect(msg.payload.boardId).toBe(boardId)
    expect(msg.payload.card.title).toBe('Second')
    ws.close()
  })

  it('emits events from MCP tools (claim, note, done)', async () => {
    const ws = await connect()

    const claimed = nextEvent(ws, 'CardClaimed')
    await callTool('claim_card', { card_id: cardId, worker_id: workerId })
    expect((await claimed).payload).toMatchObject({ boardId, cardId, workerId })

    const noted = nextEvent(ws, 'CardNoteAdded')
    await callTool('add_card_note', { card_id: cardId, note: 'progress' })
    expect((await noted).payload.boardId).toBe(boardId)

    const done = nextEvent(ws, 'CardCompleted')
    await callTool('mark_card_done', { card_id: cardId, summary: 'finished' })
    expect((await done).payload).toMatchObject({ boardId, cardId })

    ws.close()
  })

  it('responds to client ping with markAlive (connection stays open)', async () => {
    const ws = await connect()
    ws.send(JSON.stringify({ type: 'pong' }))
    await new Promise((r) => setTimeout(r, 50))
    expect(ws.readyState).toBe(WebSocket.OPEN)
    ws.close()
  })
})

describe('hub heartbeat', () => {
  it('pings clients and drops ones that miss a pong', () => {
    vi.useFakeTimers()
    try {
      const hub = new Hub()
      const sent: string[] = []
      let closed = false
      const tracked = hub.add({
        send: (d) => sent.push(d),
        close: () => { closed = true },
      })
      expect(hub.size()).toBe(1)

      vi.advanceTimersByTime(30_000)
      expect(sent.some((d) => JSON.parse(d).type === 'ping')).toBe(true)
      expect(hub.size()).toBe(1)

      vi.advanceTimersByTime(30_000)
      expect(hub.size()).toBe(0)
      expect(closed).toBe(true)
      void tracked
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps clients that respond to pings', () => {
    vi.useFakeTimers()
    try {
      const hub = new Hub()
      const tracked = hub.add({ send: () => {}, close: () => {} })
      vi.advanceTimersByTime(30_000)
      hub.markAlive(tracked)
      vi.advanceTimersByTime(30_000)
      expect(hub.size()).toBe(1)
      hub.remove(tracked)
    } finally {
      vi.useRealTimers()
    }
  })

  it('drops clients whose send throws during broadcast', () => {
    const hub = new Hub()
    const good: string[] = []
    hub.add({ send: (d) => good.push(d), close: () => {} })
    hub.add({ send: () => { throw new Error('gone') }, close: () => {} })
    expect(hub.size()).toBe(2)
    hub.broadcast(makeEnvelope('CardUpdated', { boardId: 1 }))
    expect(hub.size()).toBe(1)
    expect(good).toHaveLength(1)
  })
})
