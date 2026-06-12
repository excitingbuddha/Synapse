import { Hono } from 'hono'
import { z } from 'zod'
import type { Env } from '../app'
import { publish } from '../realtime/publisher'
import { parsePrompt } from '../importPrompt'

const PRIORITIES = ['low', 'med', 'high', 'urgent'] as const

const createSchema = z.object({
  title: z.string().min(1),
  columnId: z.number().int(),
  repo: z.string().optional(),
  branch: z.string().optional(),
  goal: z.string().optional(),
  context: z.string().optional(),
  acceptance_criteria: z.string().optional(),
  constraints: z.string().optional(),
  expected_output: z.string().optional(),
  do_not_do: z.string().optional(),
  priority: z.enum(PRIORITIES).optional(),
  worker_id: z.number().int().nullable().optional(),
  pr_url: z.string().optional(),
  card_type: z.enum(['plan', 'build']).optional(),
  plan_status: z.enum(['planning', 'review', 'approved', 'archived']).nullable().optional(),
  parent_card_id: z.number().int().nullable().optional(),
})

const patchSchema = createSchema.partial().omit({ columnId: true })

const moveSchema = z.object({
  columnId: z.number().int(),
  position: z.number().int().min(0),
})

const FIELDS = [
  'title', 'repo', 'branch', 'goal', 'context', 'acceptance_criteria',
  'constraints', 'expected_output', 'do_not_do', 'priority', 'worker_id', 'pr_url',
  'original_prompt', 'card_type', 'plan_status', 'parent_card_id',
] as const

const importSchema = z.object({
  columnId: z.number().int(),
  prompt: z.string().min(1),
  title: z.string().optional(),
  repo: z.string().optional(),
  branch: z.string().optional(),
  priority: z.enum(PRIORITIES).optional(),
  worker_id: z.number().int().nullable().optional(),
})

function renumber(db: Env['Variables']['db'], columnId: number) {
  const rows = db
    .prepare('SELECT id FROM cards WHERE column_id = ? ORDER BY position')
    .all(columnId) as { id: number }[]
  const upd = db.prepare('UPDATE cards SET position = ? WHERE id = ?')
  rows.forEach((r, i) => upd.run(i, r.id))
}

function doneColumnId(db: Env['Variables']['db'], boardId: number): number | null {
  const named = db
    .prepare("SELECT id FROM columns WHERE board_id = ? AND lower(name) = 'done'")
    .get(boardId) as { id: number } | undefined
  if (named) return named.id
  const last = db
    .prepare('SELECT id FROM columns WHERE board_id = ? ORDER BY position DESC LIMIT 1')
    .get(boardId) as { id: number } | undefined
  return last?.id ?? null
}

export function cardsRoutes() {
  const r = new Hono<Env>()

  r.get('/boards/:id/cards', (c) => {
    const rows = c.get('db')
      .prepare(
        `SELECT *,
           (SELECT COUNT(*) FROM card_questions q WHERE q.card_id = cards.id AND q.status = 'open' AND q.kind = 'question') AS open_question_count,
           (SELECT COUNT(*) FROM card_questions q WHERE q.card_id = cards.id AND q.status = 'open' AND q.kind = 'review') AS open_review_count
         FROM cards WHERE board_id = ? ORDER BY column_id, position`,
      )
      .all(c.req.param('id'))
    return c.json(rows)
  })

  r.post('/boards/:id/cards', async (c) => {
    const body = createSchema.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) return c.json({ error: body.error.flatten() }, 400)
    const db = c.get('db')
    const col = db
      .prepare('SELECT id FROM columns WHERE id = ? AND board_id = ?')
      .get(body.data.columnId, c.req.param('id'))
    if (!col) return c.json({ error: 'column not found on board' }, 404)
    if (body.data.worker_id != null) {
      const worker = db.prepare('SELECT id FROM workers WHERE id = ?').get(body.data.worker_id)
      if (!worker) return c.json({ error: 'worker not found' }, 400)
    }
    const max = db
      .prepare('SELECT COALESCE(MAX(position), -1) AS m FROM cards WHERE column_id = ?')
      .get(body.data.columnId) as { m: number }
    const d = body.data
    if (d.parent_card_id != null) {
      const parent = db.prepare('SELECT id FROM cards WHERE id = ?').get(d.parent_card_id)
      if (!parent) return c.json({ error: 'parent card not found' }, 400)
    }
    const cardType = d.card_type ?? 'build'
    if (cardType !== 'plan' && d.plan_status != null) {
      return c.json({ error: 'plan_status is only valid for plan cards' }, 400)
    }
    const planStatus = cardType === 'plan' ? (d.plan_status ?? 'planning') : null
    const info = db.prepare(`
      INSERT INTO cards (board_id, column_id, position, title, repo, branch, goal, context,
        acceptance_criteria, constraints, expected_output, do_not_do, priority, worker_id, pr_url,
        card_type, plan_status, parent_card_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      c.req.param('id'), d.columnId, max.m + 1, d.title, d.repo ?? '', d.branch ?? '',
      d.goal ?? '', d.context ?? '', d.acceptance_criteria ?? '', d.constraints ?? '',
      d.expected_output ?? '', d.do_not_do ?? '', d.priority ?? 'med',
      d.worker_id ?? null, d.pr_url ?? '',
      cardType, planStatus, d.parent_card_id ?? null
    )
    const created = db.prepare('SELECT * FROM cards WHERE id = ?').get(info.lastInsertRowid) as any
    publish('CardCreated', { boardId: created.board_id, card: created })
    return c.json(created, 201)
  })

  r.post('/boards/:id/cards/import', async (c) => {
    const body = importSchema.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) return c.json({ error: body.error.flatten() }, 400)
    const db = c.get('db')
    const col = db
      .prepare('SELECT id FROM columns WHERE id = ? AND board_id = ?')
      .get(body.data.columnId, c.req.param('id'))
    if (!col) return c.json({ error: 'column not found on board' }, 404)
    if (body.data.worker_id != null) {
      const worker = db.prepare('SELECT id FROM workers WHERE id = ?').get(body.data.worker_id)
      if (!worker) return c.json({ error: 'worker not found' }, 400)
    }
    const parsed = parsePrompt(body.data.prompt)
    const d = body.data
    const title = (d.title && d.title.trim()) || parsed.title || 'Imported task'
    const max = db
      .prepare('SELECT COALESCE(MAX(position), -1) AS m FROM cards WHERE column_id = ?')
      .get(d.columnId) as { m: number }
    const info = db.prepare(`
      INSERT INTO cards (board_id, column_id, position, title, repo, branch, goal, context,
        acceptance_criteria, constraints, expected_output, do_not_do, priority, worker_id, pr_url,
        prompt_frozen, original_prompt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      c.req.param('id'), d.columnId, max.m + 1, title, d.repo ?? '', d.branch ?? '',
      parsed.goal, parsed.context, parsed.acceptance_criteria, parsed.constraints,
      parsed.expected_output, parsed.do_not_do, d.priority ?? 'med',
      d.worker_id ?? null, '', body.data.prompt, body.data.prompt
    )
    const created = db.prepare('SELECT * FROM cards WHERE id = ?').get(info.lastInsertRowid) as any
    publish('CardCreated', { boardId: created.board_id, card: created })
    return c.json(created, 201)
  })

  r.get('/cards/:id', (c) => {
    const db = c.get('db')
    const card = db.prepare('SELECT * FROM cards WHERE id = ?').get(c.req.param('id')) as any
    if (!card) return c.json({ error: 'not found' }, 404)
    const links = db
      .prepare('SELECT * FROM card_links WHERE card_id = ? ORDER BY position')
      .all(c.req.param('id'))
    const questions = db
      .prepare('SELECT * FROM card_questions WHERE card_id = ? ORDER BY created_at, id')
      .all(card.id)
    if (card.card_type === 'plan') {
      const doneCol = doneColumnId(db, card.board_id)
      const children = db.prepare(
        `SELECT c.id, c.title, c.column_id, col.name AS column_name
         FROM cards c JOIN columns col ON col.id = c.column_id
         WHERE c.parent_card_id = ? ORDER BY c.position`
      ).all(card.id) as { id: number; title: string; column_id: number; column_name: string }[]
      const childrenOut = children.map((ch) => ({ ...ch, done: ch.column_id === doneCol }))
      return c.json({ ...card, links, questions, children: childrenOut })
    }
    const parent = card.parent_card_id != null
      ? (db.prepare('SELECT id, title FROM cards WHERE id = ?').get(card.parent_card_id) as { id: number; title: string } | undefined) ?? null
      : null
    return c.json({ ...card, links, questions, parent })
  })

  r.patch('/cards/:id', async (c) => {
    const body = patchSchema.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) return c.json({ error: body.error.flatten() }, 400)
    const db = c.get('db')
    const card = db.prepare('SELECT * FROM cards WHERE id = ?').get(c.req.param('id')) as any
    if (!card) return c.json({ error: 'not found' }, 404)
    if (body.data.worker_id != null) {
      const worker = db.prepare('SELECT id FROM workers WHERE id = ?').get(body.data.worker_id)
      if (!worker) return c.json({ error: 'worker not found' }, 400)
    }
    if (body.data.parent_card_id != null) {
      if (body.data.parent_card_id === card.id) {
        return c.json({ error: 'card cannot be its own parent' }, 400)
      }
      const parent = db.prepare('SELECT id FROM cards WHERE id = ?').get(body.data.parent_card_id)
      if (!parent) return c.json({ error: 'parent card not found' }, 400)
    }
    const merged = { ...card, ...body.data }
    if (merged.card_type === 'plan') {
      if (merged.plan_status == null) merged.plan_status = 'planning'
    } else {
      if (body.data.plan_status != null) {
        return c.json({ error: 'plan_status is only valid for plan cards' }, 400)
      }
      merged.plan_status = null
    }
    db.prepare(`
      UPDATE cards SET ${FIELDS.map((f) => `${f} = ?`).join(', ')}, updated_at = datetime('now')
      WHERE id = ?
    `).run(...FIELDS.map((f) => merged[f]), card.id)
    const updated = db.prepare('SELECT * FROM cards WHERE id = ?').get(card.id) as any
    publish('CardUpdated', { boardId: updated.board_id, card: updated })
    return c.json(updated)
  })

  r.post('/cards/:id/move', async (c) => {
    const body = moveSchema.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) return c.json({ error: body.error.flatten() }, 400)
    const db = c.get('db')
    const card = db.prepare('SELECT * FROM cards WHERE id = ?').get(c.req.param('id')) as any
    if (!card) return c.json({ error: 'not found' }, 404)
    const col = db
      .prepare('SELECT id FROM columns WHERE id = ? AND board_id = ?')
      .get(body.data.columnId, card.board_id)
    if (!col) return c.json({ error: 'column not found on board' }, 404)
    db.transaction(() => {
      db.prepare('UPDATE cards SET column_id = ?, position = ? WHERE id = ?')
        .run(body.data.columnId, body.data.position * 2 + 1, card.id)
      const rows = db
        .prepare('SELECT id FROM cards WHERE column_id = ? AND id != ? ORDER BY position')
        .all(body.data.columnId, card.id) as { id: number }[]
      rows.splice(body.data.position, 0, { id: card.id })
      const upd = db.prepare('UPDATE cards SET position = ? WHERE id = ?')
      rows.forEach((x, i) => upd.run(i, x.id))
      if (card.column_id !== body.data.columnId) renumber(db, card.column_id)
    })()
    const moved = db.prepare('SELECT * FROM cards WHERE id = ?').get(card.id) as any
    publish('CardMoved', { boardId: moved.board_id, card: moved, fromColumnId: card.column_id })
    return c.json(moved)
  })

  r.delete('/cards/:id', (c) => {
    const db = c.get('db')
    const card = db.prepare('SELECT * FROM cards WHERE id = ?').get(c.req.param('id')) as any
    if (!card) return c.json({ error: 'not found' }, 404)
    db.transaction(() => {
      db.prepare('DELETE FROM cards WHERE id = ?').run(card.id)
      renumber(db, card.column_id)
    })()
    publish('CardDeleted', { boardId: card.board_id, cardId: card.id, columnId: card.column_id })
    return c.body(null, 204)
  })

  const convertSchema = z.object({ tasks: z.array(z.object({ title: z.string().min(1) })).min(1) })

  r.post('/cards/:id/convert', async (c) => {
    const db = c.get('db')
    const id = Number(c.req.param('id'))
    const plan = db.prepare('SELECT * FROM cards WHERE id = ?').get(id) as any
    if (!plan) return c.json({ error: 'not found' }, 404)
    if (plan.card_type !== 'plan') return c.json({ error: 'card is not a plan' }, 400)
    const parsed = convertSchema.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) return c.json({ error: 'invalid body' }, 400)

    const firstColRow = db.prepare('SELECT id FROM columns WHERE board_id = ? ORDER BY position LIMIT 1').get(plan.board_id) as { id: number } | undefined
    if (!firstColRow) return c.json({ error: 'board has no columns' }, 400)
    const firstColId = firstColRow.id

    const existing = db.prepare('SELECT title FROM cards WHERE parent_card_id = ?').all(id) as { title: string }[]
    const existingNorm = new Set(existing.map((e) => e.title.trim().toLowerCase()))

    const planLinks = db.prepare('SELECT label, url, type, position FROM card_links WHERE card_id = ? ORDER BY position').all(id) as { label: string; url: string; type: string | null; position: number }[]

    const created = db.transaction(() => {
      const out: any[] = []
      for (const t of parsed.data.tasks) {
        const norm = t.title.trim().toLowerCase()
        if (existingNorm.has(norm)) continue
        existingNorm.add(norm)
        const pos = (db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM cards WHERE column_id = ?').get(firstColId) as { p: number }).p
        const info = db.prepare(`
          INSERT INTO cards (board_id, column_id, position, title, repo, branch, goal, context,
            acceptance_criteria, constraints, priority, card_type, parent_card_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'build', ?)
        `).run(
          plan.board_id, firstColId, pos, t.title.trim(),
          plan.repo, plan.branch, plan.goal, plan.context,
          plan.acceptance_criteria, plan.constraints, plan.priority, id
        )
        const childId = Number(info.lastInsertRowid)
        for (const l of planLinks) {
          db.prepare('INSERT INTO card_links (card_id, label, url, type, position) VALUES (?, ?, ?, ?, ?)').run(childId, l.label, l.url, l.type, l.position)
        }
        out.push(db.prepare('SELECT * FROM cards WHERE id = ?').get(childId))
      }
      return out
    })()
    for (const child of created) {
      publish('CardCreated', { boardId: plan.board_id, card: child })
    }
    return c.json(created, 201)
  })

  return r
}
