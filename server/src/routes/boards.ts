import { Hono } from 'hono'
import { z } from 'zod'
import type { Env } from '../app'
import { DEFAULT_COLUMNS, DEFAULT_TEMPLATE } from '../db'
import { publish } from '../realtime/publisher'

const createSchema = z.object({ name: z.string().min(1) })
const patchSchema = z.object({
  name: z.string().min(1).optional(),
  prompt_template: z.string().optional(),
})

export function boardsRoutes() {
  const r = new Hono<Env>()

  r.get('/boards', (c) => {
    const rows = c.get('db').prepare('SELECT * FROM boards ORDER BY id').all()
    return c.json(rows)
  })

  r.post('/boards', async (c) => {
    const body = createSchema.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) return c.json({ error: body.error.flatten() }, 400)
    const db = c.get('db')
    const board = db.transaction(() => {
      const info = db
        .prepare('INSERT INTO boards (name, prompt_template) VALUES (?, ?)')
        .run(body.data.name, DEFAULT_TEMPLATE)
      const insertCol = db.prepare(
        'INSERT INTO columns (board_id, name, position) VALUES (?, ?, ?)'
      )
      DEFAULT_COLUMNS.forEach((name, i) => insertCol.run(info.lastInsertRowid, name, i))
      return db.prepare('SELECT * FROM boards WHERE id = ?').get(info.lastInsertRowid)
    })()
    publish('BoardUpdated', { boardId: (board as any).id, board })
    return c.json(board, 201)
  })

  r.get('/boards/:id', (c) => {
    const db = c.get('db')
    const board = db.prepare('SELECT * FROM boards WHERE id = ?').get(c.req.param('id'))
    if (!board) return c.json({ error: 'not found' }, 404)
    const columns = db
      .prepare('SELECT * FROM columns WHERE board_id = ? ORDER BY position')
      .all(c.req.param('id'))
    return c.json({ ...board, columns })
  })

  r.patch('/boards/:id', async (c) => {
    const body = patchSchema.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) return c.json({ error: body.error.flatten() }, 400)
    const db = c.get('db')
    const existing = db.prepare('SELECT * FROM boards WHERE id = ?').get(c.req.param('id'))
    if (!existing) return c.json({ error: 'not found' }, 404)
    const { name, prompt_template } = { ...(existing as any), ...body.data }
    db.prepare(
      "UPDATE boards SET name = ?, prompt_template = ?, updated_at = datetime('now') WHERE id = ?"
    ).run(name, prompt_template, c.req.param('id'))
    const board = db.prepare('SELECT * FROM boards WHERE id = ?').get(c.req.param('id'))
    publish('BoardUpdated', { boardId: (board as any).id, board })
    return c.json(board)
  })

  r.delete('/boards/:id', (c) => {
    const id = Number(c.req.param('id'))
    c.get('db').prepare('DELETE FROM boards WHERE id = ?').run(id)
    publish('BoardUpdated', { boardId: id, deleted: true })
    return c.body(null, 204)
  })

  return r
}
