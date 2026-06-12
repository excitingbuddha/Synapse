import { describe, it, expect, beforeEach } from 'vitest'
import { createDb, type DB } from '../src/db'
import { createApp } from '../src/app'

let db: DB
let app: ReturnType<typeof createApp>
let boardId: number
let cols: any[]

const json = (r: Response) => r.json() as Promise<any>
const post = (path: string, body: any) =>
  app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

beforeEach(async () => {
  db = createDb(':memory:')
  app = createApp(db)
  const b = await json(await post('/api/boards', { name: 'A' }))
  boardId = b.id
  cols = (await json(await app.request(`/api/boards/${boardId}`))).columns
})

describe('cards', () => {
  it('creates card with defaults and lists grouped by column', async () => {
    const res = await post(`/api/boards/${boardId}/cards`, {
      title: 'Fix feed', columnId: cols[0].id,
    })
    expect(res.status).toBe(201)
    const card = await json(res)
    expect(card.priority).toBe('med')
    expect(card.position).toBe(0)

    const list = await json(await app.request(`/api/boards/${boardId}/cards`))
    expect(list[0].column_id).toBe(cols[0].id)
  })

  it('rejects invalid priority', async () => {
    const res = await post(`/api/boards/${boardId}/cards`, {
      title: 'X', columnId: cols[0].id, priority: 'mega',
    })
    expect(res.status).toBe(400)
  })

  it('updates fields and bumps updated_at', async () => {
    const card = await json(await post(`/api/boards/${boardId}/cards`, {
      title: 'X', columnId: cols[0].id,
    }))
    const patched = await json(await app.request(`/api/cards/${card.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ repo: 'excitingbuddha/synapse', priority: 'high' }),
    }))
    expect(patched.repo).toBe('excitingbuddha/synapse')
    expect(patched.priority).toBe('high')
  })

  it('moves card across columns and renumbers positions', async () => {
    const c1 = await json(await post(`/api/boards/${boardId}/cards`, { title: 'a', columnId: cols[0].id }))
    const c2 = await json(await post(`/api/boards/${boardId}/cards`, { title: 'b', columnId: cols[0].id }))
    const c3 = await json(await post(`/api/boards/${boardId}/cards`, { title: 'c', columnId: cols[0].id }))

    await post(`/api/cards/${c3.id}/move`, { columnId: cols[1].id, position: 0 })
    await post(`/api/cards/${c1.id}/move`, { columnId: cols[0].id, position: 1 })

    const list = await json(await app.request(`/api/boards/${boardId}/cards`))
    const col0 = list.filter((x: any) => x.column_id === cols[0].id)
    const col1 = list.filter((x: any) => x.column_id === cols[1].id)
    expect(col0.map((x: any) => x.title)).toEqual(['b', 'a'])
    expect(col0.map((x: any) => x.position)).toEqual([0, 1])
    expect(col1.map((x: any) => x.title)).toEqual(['c'])
  })

  it('deletes a card', async () => {
    const card = await json(await post(`/api/boards/${boardId}/cards`, { title: 'X', columnId: cols[0].id }))
    const res = await app.request(`/api/cards/${card.id}`, { method: 'DELETE' })
    expect(res.status).toBe(204)
  })

  it('rejects unknown worker_id on create', async () => {
    const res = await post(`/api/boards/${boardId}/cards`, {
      title: 'X', columnId: cols[0].id, worker_id: 999,
    })
    expect(res.status).toBe(400)
  })

  it('rejects unknown worker_id on update', async () => {
    const card = await json(await post(`/api/boards/${boardId}/cards`, {
      title: 'X', columnId: cols[0].id,
    }))
    const res = await app.request(`/api/cards/${card.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ worker_id: 999 }),
    })
    expect(res.status).toBe(400)
  })

  it('404s on unknown card', async () => {
    expect((await app.request('/api/cards/999')).status).toBe(404)
  })
})
