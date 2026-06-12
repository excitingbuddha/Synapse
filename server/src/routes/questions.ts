import { Hono } from 'hono'
import { z } from 'zod'
import type { Env } from '../app'
import { publish } from '../realtime/publisher'

const createSchema = z.object({
  question: z.string().min(1),
  context: z.string().optional(),
  asked_by: z.string().optional(),
})

const patchSchema = z.object({
  answer: z.string().optional(),
  answered_by: z.string().optional(),
  status: z.enum(['open', 'answered', 'dismissed']).optional(),
})

export function questionsRoutes() {
  const r = new Hono<Env>()

  r.get('/cards/:id/questions', (c) => {
    const db = c.get('db')
    const cardId = Number(c.req.param('id'))
    const card = db.prepare('SELECT id FROM cards WHERE id = ?').get(cardId)
    if (!card) return c.json({ error: 'card not found' }, 404)
    const rows = db
      .prepare('SELECT * FROM card_questions WHERE card_id = ? ORDER BY created_at, id')
      .all(cardId)
    return c.json(rows)
  })

  r.post('/cards/:id/questions', async (c) => {
    const body = createSchema.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) return c.json({ error: body.error.flatten() }, 400)
    const db = c.get('db')
    const cardId = Number(c.req.param('id'))
    const card = db.prepare('SELECT id, board_id FROM cards WHERE id = ?').get(cardId) as
      | { id: number; board_id: number }
      | undefined
    if (!card) return c.json({ error: 'card not found' }, 404)
    const info = db
      .prepare(
        'INSERT INTO card_questions (card_id, question, context, asked_by) VALUES (?, ?, ?, ?)',
      )
      .run(cardId, body.data.question, body.data.context ?? null, body.data.asked_by ?? null)
    const question = db
      .prepare('SELECT * FROM card_questions WHERE id = ?')
      .get(info.lastInsertRowid as number)
    publish('QuestionAsked', { boardId: card.board_id, cardId: card.id, question })
    return c.json(question, 201)
  })

  r.patch('/questions/:id', async (c) => {
    const body = patchSchema.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) return c.json({ error: body.error.flatten() }, 400)
    const db = c.get('db')
    const id = Number(c.req.param('id'))
    const existing = db.prepare('SELECT * FROM card_questions WHERE id = ?').get(id) as
      | { id: number; card_id: number }
      | undefined
    if (!existing) return c.json({ error: 'question not found' }, 404)

    const { answer, answered_by, status } = body.data
    let event: 'QuestionAnswered' | 'QuestionDismissed' | 'QuestionAsked' = 'QuestionAnswered'

    if (status === 'dismissed') {
      db.prepare(
        "UPDATE card_questions SET status = 'dismissed', updated_at = datetime('now') WHERE id = ?",
      ).run(id)
      event = 'QuestionDismissed'
    } else if (status === 'open') {
      db.prepare(
        "UPDATE card_questions SET status = 'open', answer = NULL, answered_by = NULL, answered_at = NULL, updated_at = datetime('now') WHERE id = ?",
      ).run(id)
      event = 'QuestionAsked'
    } else if (answer !== undefined) {
      db.prepare(
        "UPDATE card_questions SET answer = ?, answered_by = ?, status = 'answered', answered_at = datetime('now'), updated_at = datetime('now') WHERE id = ?",
      ).run(answer, answered_by ?? null, id)
      event = 'QuestionAnswered'
    } else {
      db.prepare("UPDATE card_questions SET updated_at = datetime('now') WHERE id = ?").run(id)
    }

    const card = db.prepare('SELECT board_id FROM cards WHERE id = ?').get(existing.card_id) as {
      board_id: number
    }
    const question = db.prepare('SELECT * FROM card_questions WHERE id = ?').get(id)
    publish(event, { boardId: card.board_id, cardId: existing.card_id, question })
    return c.json(question)
  })

  return r
}
