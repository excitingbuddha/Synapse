import { describe, it, expect, beforeEach } from 'vitest'
import { createDb, type DB } from '../src/db'
import { createApp } from '../src/app'

let db: DB
let app: ReturnType<typeof createApp>

const json = (r: Response) => r.json() as Promise<any>
const post = (path: string, body: any) =>
  app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

beforeEach(() => {
  db = createDb(':memory:')
  app = createApp(db)
})

describe('workers', () => {
  it('CRUD roundtrip', async () => {
    const w = await json(await post('/api/workers', {
      name: 'cc-main', agent_type: 'claude-code', model: 'opus', environment: 'local',
      default_working_dir: '~/code', notes: 'strong at Go',
    }))
    expect(w.active).toBe(1)

    const list = await json(await app.request('/api/workers'))
    expect(list).toHaveLength(1)

    const patched = await json(await app.request(`/api/workers/${w.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ active: false, model: 'sonnet' }),
    }))
    expect(patched.active).toBe(0)
    expect(patched.model).toBe('sonnet')

    expect((await app.request(`/api/workers/${w.id}`, { method: 'DELETE' })).status).toBe(204)
  })

  it('rejects missing name', async () => {
    expect((await post('/api/workers', {})).status).toBe(400)
  })

  it('register creates a new worker', async () => {
    const res = await post('/api/workers/register', { name: 'Match Listing Agent' })
    expect(res.status).toBe(200)
    const body = await json(res)
    expect(body.created).toBe(true)
    expect(body.worker.id).toBeGreaterThan(0)
    expect(body.worker.name).toBe('Match Listing Agent')
  })

  it('register reuses an existing worker by name', async () => {
    const first = await json(await post('/api/workers/register', { name: 'Feed Pipeline Agent' }))
    const second = await json(await post('/api/workers/register', { name: 'Feed Pipeline Agent' }))
    expect(first.created).toBe(true)
    expect(second.created).toBe(false)
    expect(second.worker.id).toBe(first.worker.id)
  })

  it('register is idempotent under repeated calls (one row)', async () => {
    for (let i = 0; i < 5; i++) {
      await post('/api/workers/register', { name: 'OpenCode Agent Alpha' })
    }
    const row = db.prepare("SELECT COUNT(*) AS n FROM workers WHERE name = ?").get('OpenCode Agent Alpha') as { n: number }
    expect(row.n).toBe(1)
  })

  it('register trims the name so " Agent " and "Agent" are the same worker', async () => {
    const spaced = await json(await post('/api/workers/register', { name: ' Agent ' }))
    const tight = await json(await post('/api/workers/register', { name: 'Agent' }))
    expect(tight.created).toBe(false)
    expect(tight.worker.id).toBe(spaced.worker.id)
    expect(spaced.worker.name).toBe('Agent')
  })

  it('register rejects a blank name', async () => {
    const res = await post('/api/workers/register', { name: '   ' })
    expect(res.status).toBe(400)
  })

  it('register reuses the lowest id when duplicate names already exist', async () => {
    const a = db.prepare("INSERT INTO workers(name) VALUES('Dup')").run()
    const b = db.prepare("INSERT INTO workers(name) VALUES('Dup')").run()
    expect(Number(b.lastInsertRowid)).toBeGreaterThan(Number(a.lastInsertRowid))
    const body = await json(await post('/api/workers/register', { name: 'Dup' }))
    expect(body.created).toBe(false)
    expect(body.worker.id).toBe(Number(a.lastInsertRowid))
  })

  it('lists active workers first, then most recently active', async () => {
    db.prepare("INSERT INTO workers(name, active, updated_at) VALUES('old-active', 1, '2020-01-01 00:00:00')").run()
    db.prepare("INSERT INTO workers(name, active, updated_at) VALUES('new-active', 1, '2024-01-01 00:00:00')").run()
    db.prepare("INSERT INTO workers(name, active, updated_at) VALUES('idle', 0, '2025-01-01 00:00:00')").run()

    const list = await json(await app.request('/api/workers'))
    expect(list.map((w: any) => w.name)).toEqual(['new-active', 'old-active', 'idle'])
  })
})

describe('links', () => {
  it('adds, edits, deletes links on a card', async () => {
    const b = await json(await post('/api/boards', { name: 'A' }))
    const cols = (await json(await app.request(`/api/boards/${b.id}`))).columns
    const card = await json(await post(`/api/boards/${b.id}/cards`, { title: 'X', columnId: cols[0].id }))

    const link = await json(await post(`/api/cards/${card.id}/links`, {
      label: 'Design Doc', url: 'https://example.com/doc', type: 'doc',
    }))
    expect(link.position).toBe(0)

    const patched = await json(await app.request(`/api/links/${link.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ label: 'Doc v2' }),
    }))
    expect(patched.label).toBe('Doc v2')

    expect((await app.request(`/api/links/${link.id}`, { method: 'DELETE' })).status).toBe(204)
    const detail = await json(await app.request(`/api/cards/${card.id}`))
    expect(detail.links).toHaveLength(0)
  })
})
