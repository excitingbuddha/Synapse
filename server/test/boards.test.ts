import { describe, it, expect, beforeEach } from 'vitest'
import { createDb, type DB } from '../src/db'
import { createApp } from '../src/app'

let db: DB
let app: ReturnType<typeof createApp>

beforeEach(() => {
  db = createDb(':memory:')
  app = createApp(db)
})

const json = (r: Response) => r.json() as Promise<any>

describe('boards', () => {
  it('creates a board with default columns and template', async () => {
    const res = await app.request('/api/boards', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Feed API' }),
    })
    expect(res.status).toBe(201)
    const board = await json(res)
    expect(board.name).toBe('Feed API')
    expect(board.prompt_template).toContain('{{title}}')

    const cols = await json(await app.request(`/api/boards/${board.id}`))
    expect(cols.columns.map((c: any) => c.name)).toEqual([
      'Backlog', 'Ready', 'In Progress', 'Needs Review', 'Blocked', 'Done',
    ])
  })

  it('lists, renames, deletes boards', async () => {
    const b = await json(await app.request('/api/boards', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'A' }),
    }))
    let list = await json(await app.request('/api/boards'))
    expect(list).toHaveLength(1)

    const patched = await json(await app.request(`/api/boards/${b.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'B' }),
    }))
    expect(patched.name).toBe('B')

    await app.request(`/api/boards/${b.id}`, { method: 'DELETE' })
    list = await json(await app.request('/api/boards'))
    expect(list).toHaveLength(0)
  })

  it('404s on missing board', async () => {
    const res = await app.request('/api/boards/999')
    expect(res.status).toBe(404)
  })
})

describe('columns', () => {
  it('adds, renames, reorders columns', async () => {
    const b = await json(await app.request('/api/boards', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'A' }),
    }))
    const col = await json(await app.request(`/api/boards/${b.id}/columns`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'QA' }),
    }))
    expect(col.position).toBe(6)

    const renamed = await json(await app.request(`/api/columns/${col.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'QA2', position: 0 }),
    }))
    expect(renamed.name).toBe('QA2')

    const board = await json(await app.request(`/api/boards/${b.id}`))
    expect(board.columns[0].name).toBe('QA2')
  })

  it('blocks deleting a column that has cards', async () => {
    const b = await json(await app.request('/api/boards', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'A' }),
    }))
    const board = await json(await app.request(`/api/boards/${b.id}`))
    const colId = board.columns[0].id
    const cardRes = await app.request(`/api/boards/${b.id}/cards`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'T', columnId: colId }),
    })
    expect(cardRes.status).toBe(201)
    const res = await app.request(`/api/columns/${colId}`, { method: 'DELETE' })
    expect(res.status).toBe(409)
  })

  it('deletes an empty column', async () => {
    const b = await json(await app.request('/api/boards', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'A' }),
    }))
    const board = await json(await app.request(`/api/boards/${b.id}`))
    const res = await app.request(`/api/columns/${board.columns[5].id}`, { method: 'DELETE' })
    expect(res.status).toBe(204)
  })
})
