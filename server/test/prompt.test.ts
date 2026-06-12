import { describe, it, expect, beforeEach } from 'vitest'
import { createDb, type DB } from '../src/db'
import { createApp } from '../src/app'

let db: DB
let app: ReturnType<typeof createApp>
let cardId: number
let boardId: number

const json = (r: Response) => r.json() as Promise<any>
const post = (path: string, body?: any) =>
  app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  })

beforeEach(async () => {
  db = createDb(':memory:')
  app = createApp(db)
  const b = await json(await post('/api/boards', { name: 'A' }))
  boardId = b.id
  const cols = (await json(await app.request(`/api/boards/${b.id}`))).columns
  const card = await json(await post(`/api/boards/${b.id}/cards`, {
    title: 'Fix odds feed', columnId: cols[0].id, repo: 'excitingbuddha/synapse', branch: 'fix/odds',
    goal: 'Stop dropping ticks',
  }))
  cardId = card.id
})

describe('prompt lifecycle', () => {
  it('renders live prompt from template + card fields', async () => {
    const res = await json(await app.request(`/api/cards/${cardId}/prompt`))
    expect(res.status).toBe('live')
    expect(res.rendered).toContain('# Task: Fix odds feed')
    expect(res.rendered).toContain('excitingbuddha/synapse (branch: fix/odds)')
    expect(res.rendered).toContain('_(none)_') // empty fields placeholder
  })

  it('includes worker profile when assigned', async () => {
    const w = await json(await post('/api/workers', {
      name: 'opencode-1', agent_type: 'opencode', model: 'qwen3.6-plus',
    }))
    await app.request(`/api/cards/${cardId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ worker_id: w.id }),
    })
    const res = await json(await app.request(`/api/cards/${cardId}/prompt`))
    expect(res.rendered).toContain('opencode-1')
    expect(res.rendered).toContain('qwen3.6-plus')
  })

  it('freeze → frozen status; edits persist; copy uses frozen', async () => {
    await post(`/api/cards/${cardId}/prompt/freeze`)
    let res = await json(await app.request(`/api/cards/${cardId}/prompt`))
    expect(res.status).toBe('frozen')

    await app.request(`/api/cards/${cardId}/prompt`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ promptFrozen: 'EDITED' }),
    })
    res = await json(await app.request(`/api/cards/${cardId}/prompt`))
    expect(res.rendered).toBe('EDITED')
    expect(res.status).toBe('frozen')
  })

  it('card edit after freeze → stale', async () => {
    await post(`/api/cards/${cardId}/prompt/freeze`)
    await app.request(`/api/cards/${cardId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ goal: 'changed' }),
    })
    const res = await json(await app.request(`/api/cards/${cardId}/prompt`))
    expect(res.status).toBe('stale')
  })

  it('refreeze without force → 409; with force → frozen again', async () => {
    await post(`/api/cards/${cardId}/prompt/freeze`)
    expect((await post(`/api/cards/${cardId}/prompt/freeze`)).status).toBe(409)
    expect((await post(`/api/cards/${cardId}/prompt/freeze?force=true`)).status).toBe(200)
  })

  it('prototype-chain placeholder keys pass through unrendered', async () => {
    await app.request(`/api/boards/${boardId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt_template: 'X {{constructor}} {{title}}' }),
    })
    const r = await app.request(`/api/cards/${cardId}/prompt`)
    expect(r.status).toBe(200)
    const res = await json(r)
    expect(res.status).toBe('live')
    expect(res.rendered).toContain('{{constructor}}')
    expect(res.rendered).toContain('Fix odds feed')
  })

  it('PATCH prompt on never-frozen card → 409', async () => {
    const r = await app.request(`/api/cards/${cardId}/prompt`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ promptFrozen: 'EDITED' }),
    })
    expect(r.status).toBe(409)
  })

  it('template change after freeze → stale', async () => {
    await post(`/api/cards/${cardId}/prompt/freeze`)
    await app.request(`/api/boards/${boardId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt_template: 'New template {{title}}' }),
    })
    const res = await json(await app.request(`/api/cards/${cardId}/prompt`))
    expect(res.status).toBe('stale')
  })

  it('unfreeze returns to live', async () => {
    await post(`/api/cards/${cardId}/prompt/freeze`)
    await app.request(`/api/cards/${cardId}/prompt`, { method: 'DELETE' })
    const res = await json(await app.request(`/api/cards/${cardId}/prompt`))
    expect(res.status).toBe('live')
  })
})
