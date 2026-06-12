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

  it('questions default to kind question with null resolution', async () => {
    const q = await (await post(`/api/cards/${cardId}/questions`, { question: 'Q' })).json()
    expect(q.kind).toBe('question')
    expect(q.resolution).toBeNull()
  })
})

describe('review requests REST', () => {
  it('creates an open review request with kind review', async () => {
    const res = await post(`/api/cards/${cardId}/reviews`, {
      question: 'Please approve the migration plan',
      context: 'Adds two columns',
      asked_by: 'worker1',
    })
    expect(res.status).toBe(201)
    const r = await res.json()
    expect(r.kind).toBe('review')
    expect(r.status).toBe('open')
    expect(r.resolution).toBeNull()
    expect(r.asked_by).toBe('worker1')
  })

  it('returns 404 for a review on a missing card', async () => {
    const res = await post('/api/cards/99999/reviews', { question: 'x' })
    expect(res.status).toBe(404)
  })

  it('rejects an empty review question with 400', async () => {
    const res = await post(`/api/cards/${cardId}/reviews`, { question: '' })
    expect(res.status).toBe(400)
  })

  it.each(['approved', 'rejected', 'changes_requested'] as const)(
    'resolves a review as %s',
    async (resolution) => {
      const r = await (await post(`/api/cards/${cardId}/reviews`, { question: 'Approve?' })).json()
      const updated = await (
        await patch(`/api/questions/${r.id}`, { resolution, answered_by: 'Mike' })
      ).json()
      expect(updated.status).toBe('answered')
      expect(updated.resolution).toBe(resolution)
      expect(updated.answered_by).toBe('Mike')
      expect(updated.answered_at).toBeTruthy()
    },
  )

  it('persists optional free-text feedback with a resolution', async () => {
    const r = await (await post(`/api/cards/${cardId}/reviews`, { question: 'Approve?' })).json()
    const updated = await (
      await patch(`/api/questions/${r.id}`, {
        resolution: 'changes_requested',
        answer: 'Rename the column first',
      })
    ).json()
    expect(updated.resolution).toBe('changes_requested')
    expect(updated.answer).toBe('Rename the column first')
  })

  it('rejects resolution on a plain question with 400', async () => {
    const q = await (await post(`/api/cards/${cardId}/questions`, { question: 'Q' })).json()
    const res = await patch(`/api/questions/${q.id}`, { resolution: 'approved' })
    expect(res.status).toBe(400)
  })

  it('rejects an invalid resolution value with 400', async () => {
    const r = await (await post(`/api/cards/${cardId}/reviews`, { question: 'Approve?' })).json()
    const res = await patch(`/api/questions/${r.id}`, { resolution: 'maybe' })
    expect(res.status).toBe(400)
  })

  it('reopening a resolved review clears resolution and answer', async () => {
    const r = await (await post(`/api/cards/${cardId}/reviews`, { question: 'Approve?' })).json()
    await patch(`/api/questions/${r.id}`, { resolution: 'rejected', answer: 'No' })
    const reopened = await (await patch(`/api/questions/${r.id}`, { status: 'open' })).json()
    expect(reopened.status).toBe('open')
    expect(reopened.resolution).toBeNull()
    expect(reopened.answer).toBeNull()
  })

  it('keeps review history after resolution', async () => {
    const r1 = await (await post(`/api/cards/${cardId}/reviews`, { question: 'Round 1' })).json()
    await patch(`/api/questions/${r1.id}`, { resolution: 'changes_requested', answer: 'Fix X' })
    await post(`/api/cards/${cardId}/reviews`, { question: 'Round 2' })
    const list = await (await app.request(`/api/cards/${cardId}/questions`)).json()
    const reviews = list.filter((q: { kind: string }) => q.kind === 'review')
    expect(reviews).toHaveLength(2)
    expect(reviews[0].resolution).toBe('changes_requested')
    expect(reviews[1].status).toBe('open')
  })

  it('board cards split open_question_count and open_review_count', async () => {
    await post(`/api/cards/${cardId}/questions`, { question: 'Q1' })
    await post(`/api/cards/${cardId}/reviews`, { question: 'R1' })
    await post(`/api/cards/${cardId}/reviews`, { question: 'R2' })
    const cards = await (await app.request(`/api/boards/${boardId}/cards`)).json()
    const target = cards.find((c: { id: number }) => c.id === cardId)
    expect(target.open_question_count).toBe(1)
    expect(target.open_review_count).toBe(2)
  })
})
