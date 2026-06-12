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

  it('GET plan returns children with done flag', async () => {
    const doneCol = cols.find((c) => c.name.toLowerCase() === 'done')
    const plan = await json(await post(`/api/boards/${boardId}/cards`, {
      title: 'Plan A', columnId: cols[0].id, card_type: 'plan',
    }))
    await post(`/api/boards/${boardId}/cards`, {
      title: 'Child1', columnId: cols[0].id, parent_card_id: plan.id,
    })
    await post(`/api/boards/${boardId}/cards`, {
      title: 'Child2', columnId: doneCol.id, parent_card_id: plan.id,
    })
    const body = await json(await app.request(`/api/cards/${plan.id}`))
    expect(body.children.length).toBe(2)
    const inBacklog = body.children.find((ch: any) => ch.title === 'Child1')
    const inDone = body.children.find((ch: any) => ch.title === 'Child2')
    expect(inBacklog.done).toBe(false)
    expect(inDone.done).toBe(true)
    expect(inBacklog.column_name).toBeDefined()
    expect(inDone.column_name).toBeDefined()
  })

  it('GET build returns parent', async () => {
    const plan = await json(await post(`/api/boards/${boardId}/cards`, {
      title: 'Plan B', columnId: cols[0].id, card_type: 'plan',
    }))
    const child = await json(await post(`/api/boards/${boardId}/cards`, {
      title: 'Child', columnId: cols[0].id, parent_card_id: plan.id,
    }))
    const body = await json(await app.request(`/api/cards/${child.id}`))
    expect(body.parent.id).toBe(plan.id)
    expect(body.parent.title).toBe('Plan B')
  })

  it('GET build with no parent returns parent null', async () => {
    const card = await json(await post(`/api/boards/${boardId}/cards`, {
      title: 'Lonely', columnId: cols[0].id,
    }))
    const body = await json(await app.request(`/api/cards/${card.id}`))
    expect(body.parent).toBe(null)
    expect(body.children).toBeUndefined()
  })

  it('GET plan with no children returns empty array', async () => {
    const plan = await json(await post(`/api/boards/${boardId}/cards`, {
      title: 'Childless', columnId: cols[0].id, card_type: 'plan',
    }))
    const body = await json(await app.request(`/api/cards/${plan.id}`))
    expect(Array.isArray(body.children)).toBe(true)
    expect(body.children.length).toBe(0)
  })
})

describe('convert', () => {
  it('creates build children inheriting plan context, in first column', async () => {
    const firstCol = cols[0].id
    const plan = await json(await post(`/api/boards/${boardId}/cards`, { title: 'P3', columnId: firstCol, card_type: 'plan', repo: 'r', branch: 'b', context: 'ctx', constraints: 'con', priority: 'high' }))
    const created = await json(await post(`/api/cards/${plan.id}/convert`, { tasks: [{ title: 'Backend' }, { title: 'UI' }] }))
    expect(created).toHaveLength(2)
    expect(created[0].parent_card_id).toBe(plan.id)
    expect(created[0].card_type).toBe('build')
    expect(created[0].column_id).toBe(firstCol)
    expect(created[0].repo).toBe('r')
    expect(created[0].context).toBe('ctx')
  })

  it('skips normalized-duplicate child titles on regeneration', async () => {
    const firstCol = cols[0].id
    const plan = await json(await post(`/api/boards/${boardId}/cards`, { title: 'P4', columnId: firstCol, card_type: 'plan' }))
    await post(`/api/cards/${plan.id}/convert`, { tasks: [{ title: 'Tests' }] })
    const second = await json(await post(`/api/cards/${plan.id}/convert`, { tasks: [{ title: ' tests ' }, { title: 'Docs' }] }))
    expect(second).toHaveLength(1)
    expect(second[0].title).toBe('Docs')
  })

  it('copies plan links to each child', async () => {
    const firstCol = cols[0].id
    const plan = await json(await post(`/api/boards/${boardId}/cards`, { title: 'P5', columnId: firstCol, card_type: 'plan' }))
    await post(`/api/cards/${plan.id}/links`, { label: 'spec', url: 'https://x', type: 'doc' })
    const created = await json(await post(`/api/cards/${plan.id}/convert`, { tasks: [{ title: 'Backend' }] }))
    const child = await json(await app.request(`/api/cards/${created[0].id}`))
    expect(child.links).toHaveLength(1)
    expect(child.links[0].label).toBe('spec')
    expect(child.links[0].url).toBe('https://x')
  })

  it('rejects converting a non-plan card', async () => {
    const firstCol = cols[0].id
    const build = await json(await post(`/api/boards/${boardId}/cards`, { title: 'B', columnId: firstCol }))
    const res = await post(`/api/cards/${build.id}/convert`, { tasks: [{ title: 'X' }] })
    expect(res.status).toBe(400)
  })
})
