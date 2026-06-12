import { describe, it, expect, beforeEach } from 'vitest'
import { createDb } from '../src/db'
import { createApp } from '../src/app'

let app: ReturnType<typeof createApp>
let boardId: number
let otherBoardId: number

async function post(path: string, body: unknown) {
  return app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}
async function patch(path: string, body: unknown) {
  return app.request(path, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function makeCard(bId: number, title: string): Promise<number> {
  const cols = (await (await app.request(`/api/boards/${bId}`)).json()).columns
  const card = await (
    await post(`/api/boards/${bId}/cards`, { title, columnId: cols[0].id })
  ).json()
  return card.id
}

beforeEach(async () => {
  const db = createDb(':memory:')
  app = createApp(db)
  const board = await (await post('/api/boards', { name: 'B1' })).json()
  boardId = board.id
  const other = await (await post('/api/boards', { name: 'B2' })).json()
  otherBoardId = other.id
})

describe('board notifications endpoint', () => {
  it('returns open questions and reviews with card_title', async () => {
    const cardId = await makeCard(boardId, 'Card One')
    await post(`/api/cards/${cardId}/questions`, { question: 'Q1?', asked_by: 'agent-a' })
    await post(`/api/cards/${cardId}/reviews`, { question: 'Review me', asked_by: 'agent-b' })

    const res = await app.request(`/api/boards/${boardId}/questions?status=open`)
    expect(res.status).toBe(200)
    const rows = await res.json()
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      expect(row.card_title).toBe('Card One')
      expect(row.card_id).toBe(cardId)
    }
    const kinds = rows.map((r: { kind: string }) => r.kind).sort()
    expect(kinds).toEqual(['question', 'review'])
  })

  it('excludes non-open requests', async () => {
    const cardId = await makeCard(boardId, 'Card One')
    await post(`/api/cards/${cardId}/questions`, { question: 'Q2?' })
    const q3 = await (await post(`/api/cards/${cardId}/questions`, { question: 'Q3?' })).json()
    await patch(`/api/questions/${q3.id}`, { answer: 'done', answered_by: 'me' })

    const res = await app.request(`/api/boards/${boardId}/questions?status=open`)
    const rows = await res.json()
    expect(rows).toHaveLength(1)
    expect(rows[0].question).toBe('Q2?')
  })

  it('scopes to the board', async () => {
    const cardId = await makeCard(boardId, 'Mine')
    const otherCard = await makeCard(otherBoardId, 'Theirs')
    await post(`/api/cards/${cardId}/questions`, { question: 'mine' })
    await post(`/api/cards/${otherCard}/questions`, { question: 'theirs' })

    const res = await app.request(`/api/boards/${boardId}/questions?status=open`)
    const rows = await res.json()
    expect(rows).toHaveLength(1)
    expect(rows[0].question).toBe('mine')
  })

  it('defaults to open status when no query param', async () => {
    const cardId = await makeCard(boardId, 'Card One')
    const q = await (await post(`/api/cards/${cardId}/questions`, { question: 'Q?' })).json()
    await patch(`/api/questions/${q.id}`, { answer: 'done' })

    const res = await app.request(`/api/boards/${boardId}/questions`)
    const rows = await res.json()
    expect(rows).toHaveLength(0)
  })

  it('404s for unknown board', async () => {
    const res = await app.request('/api/boards/9999/questions')
    expect(res.status).toBe(404)
  })
})
