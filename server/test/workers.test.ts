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
