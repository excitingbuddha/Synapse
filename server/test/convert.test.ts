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

describe('plan/build card fields', () => {
  it('creates a plan card with default plan_status of planning', async () => {
    const res = await post(`/api/boards/${boardId}/cards`, {
      title: 'Plan it', columnId: cols[0].id, card_type: 'plan',
    })
    expect(res.status).toBe(201)
    const card = await json(res)
    expect(card.card_type).toBe('plan')
    expect(card.plan_status).toBe('planning')
  })

  it('defaults to build card with null plan_status', async () => {
    const res = await post(`/api/boards/${boardId}/cards`, {
      title: 'Build it', columnId: cols[0].id,
    })
    expect(res.status).toBe(201)
    const card = await json(res)
    expect(card.card_type).toBe('build')
    expect(card.plan_status).toBe(null)
  })

  it('honors explicit plan_status on a plan card', async () => {
    const res = await post(`/api/boards/${boardId}/cards`, {
      title: 'Plan review', columnId: cols[0].id, card_type: 'plan', plan_status: 'review',
    })
    expect(res.status).toBe(201)
    const card = await json(res)
    expect(card.card_type).toBe('plan')
    expect(card.plan_status).toBe('review')
  })

  it('rejects setting plan_status on a build card via PATCH', async () => {
    const card = await json(await post(`/api/boards/${boardId}/cards`, {
      title: 'Build it', columnId: cols[0].id,
    }))
    const res = await app.request(`/api/cards/${card.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ plan_status: 'planning' }),
    })
    expect(res.status).toBe(400)
  })

  it('clears plan_status when converting plan to build', async () => {
    const card = await json(await post(`/api/boards/${boardId}/cards`, {
      title: 'Plan it', columnId: cols[0].id, card_type: 'plan',
    }))
    const res = await app.request(`/api/cards/${card.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ card_type: 'build' }),
    })
    expect(res.status).toBe(200)
    const updated = await json(res)
    expect(updated.card_type).toBe('build')
    expect(updated.plan_status).toBe(null)
  })

  it('defaults plan_status when converting build to plan', async () => {
    const card = await json(await post(`/api/boards/${boardId}/cards`, {
      title: 'Build it', columnId: cols[0].id,
    }))
    const res = await app.request(`/api/cards/${card.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ card_type: 'plan' }),
    })
    expect(res.status).toBe(200)
    const updated = await json(res)
    expect(updated.card_type).toBe('plan')
    expect(updated.plan_status).toBe('planning')
  })

  it('rejects explicit plan_status on a build card create', async () => {
    const res = await post(`/api/boards/${boardId}/cards`, {
      title: 'Build it', columnId: cols[0].id, plan_status: 'review',
    })
    expect(res.status).toBe(400)
  })

  it('rejects nonexistent parent_card_id on create', async () => {
    const res = await post(`/api/boards/${boardId}/cards`, {
      title: 'Child', columnId: cols[0].id, parent_card_id: 9999,
    })
    expect(res.status).toBe(400)
  })

  it('rejects self-referencing parent_card_id via PATCH', async () => {
    const card = await json(await post(`/api/boards/${boardId}/cards`, {
      title: 'Loop', columnId: cols[0].id,
    }))
    const res = await app.request(`/api/cards/${card.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ parent_card_id: card.id }),
    })
    expect(res.status).toBe(400)
  })

  it('creates a card with a parent_card_id', async () => {
    const parent = await json(await post(`/api/boards/${boardId}/cards`, {
      title: 'Parent', columnId: cols[0].id, card_type: 'plan',
    }))
    const res = await post(`/api/boards/${boardId}/cards`, {
      title: 'Child', columnId: cols[0].id, parent_card_id: parent.id,
    })
    expect(res.status).toBe(201)
    const card = await json(res)
    expect(card.parent_card_id).toBe(parent.id)
  })
})
