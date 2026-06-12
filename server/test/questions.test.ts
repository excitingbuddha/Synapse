import { describe, it, expect, beforeEach } from 'vitest'
import { createDb } from '../src/db'
import { createApp } from '../src/app'

let app: ReturnType<typeof createApp>
let boardId: number
let cardId: number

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

beforeEach(async () => {
  const db = createDb(':memory:')
  app = createApp(db)
  const board = await (await post('/api/boards', { name: 'B' })).json()
  boardId = board.id
  const cols = (await (await app.request(`/api/boards/${boardId}`)).json()).columns
  const card = await (
    await post(`/api/boards/${boardId}/cards`, { title: 'C', columnId: cols[0].id })
  ).json()
  cardId = card.id
})

describe('questions REST', () => {
  it('creates an open question', async () => {
    const res = await post(`/api/cards/${cardId}/questions`, { question: 'Which branch?' })
    expect(res.status).toBe(201)
    const q = await res.json()
    expect(q.question).toBe('Which branch?')
    expect(q.status).toBe('open')
  })

  it('lists questions for a card', async () => {
    await post(`/api/cards/${cardId}/questions`, { question: 'Q1' })
    const res = await app.request(`/api/cards/${cardId}/questions`)
    const list = await res.json()
    expect(list).toHaveLength(1)
    expect(list[0].question).toBe('Q1')
  })

  it('answering sets status answered and answered_at', async () => {
    const q = await (await post(`/api/cards/${cardId}/questions`, { question: 'Q' })).json()
    const res = await patch(`/api/questions/${q.id}`, { answer: 'use develop', answered_by: 'Mike' })
    const updated = await res.json()
    expect(updated.status).toBe('answered')
    expect(updated.answer).toBe('use develop')
    expect(updated.answered_by).toBe('Mike')
    expect(updated.answered_at).toBeTruthy()
  })

  it('dismissing sets status dismissed', async () => {
    const q = await (await post(`/api/cards/${cardId}/questions`, { question: 'Q' })).json()
    const updated = await (await patch(`/api/questions/${q.id}`, { status: 'dismissed' })).json()
    expect(updated.status).toBe('dismissed')
  })

  it('reopening clears the answer fields', async () => {
    const q = await (await post(`/api/cards/${cardId}/questions`, { question: 'Q' })).json()
    await patch(`/api/questions/${q.id}`, { answer: 'x', answered_by: 'Mike' })
    const reopened = await (await patch(`/api/questions/${q.id}`, { status: 'open' })).json()
    expect(reopened.status).toBe('open')
    expect(reopened.answer).toBeNull()
    expect(reopened.answered_at).toBeNull()
    expect(reopened.answered_by).toBeNull()
  })

  it('rejects an empty question with 400', async () => {
    const res = await post(`/api/cards/${cardId}/questions`, { question: '' })
    expect(res.status).toBe(400)
  })

  it('returns 404 for a question that does not exist', async () => {
    const res = await patch('/api/questions/99999', { answer: 'x' })
    expect(res.status).toBe(404)
  })

  it('board cards include open_question_count', async () => {
    await post(`/api/cards/${cardId}/questions`, { question: 'Q1' })
    const q2 = await (await post(`/api/cards/${cardId}/questions`, { question: 'Q2' })).json()
    await patch(`/api/questions/${q2.id}`, { status: 'dismissed' })
    const cards = await (await app.request(`/api/boards/${boardId}/cards`)).json()
    const target = cards.find((c: { id: number }) => c.id === cardId)
    expect(target.open_question_count).toBe(1)
  })

  it('card detail includes questions array', async () => {
    await post(`/api/cards/${cardId}/questions`, { question: 'Q1' })
    const detail = await (await app.request(`/api/cards/${cardId}`)).json()
    expect(detail.questions).toHaveLength(1)
    expect(detail.questions[0].question).toBe('Q1')
  })
})
