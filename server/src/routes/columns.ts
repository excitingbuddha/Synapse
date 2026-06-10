import { Hono } from 'hono'
import { z } from 'zod'
import type { Env } from '../app'

const createSchema = z.object({ name: z.string().min(1) })
const patchSchema = z.object({
  name: z.string().min(1).optional(),
  position: z.number().int().min(0).optional(),
})

export function columnsRoutes() {
  const r = new Hono<Env>()

  r.post('/boards/:id/columns', async (c) => {
    const body = createSchema.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) return c.json({ error: body.error.flatten() }, 400)
    const db = c.get('db')
    const board = db.prepare('SELECT id FROM boards WHERE id = ?').get(c.req.param('id'))
    if (!board) return c.json({ error: 'not found' }, 404)
    const max = db
      .prepare('SELECT COALESCE(MAX(position), -1) AS m FROM columns WHERE board_id = ?')
      .get(c.req.param('id')) as { m: number }
    const info = db
      .prepare('INSERT INTO columns (board_id, name, position) VALUES (?, ?, ?)')
      .run(c.req.param('id'), body.data.name, max.m + 1)
    return c.json(db.prepare('SELECT * FROM columns WHERE id = ?').get(info.lastInsertRowid), 201)
  })

  r.patch('/columns/:id', async (c) => {
    const body = patchSchema.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) return c.json({ error: body.error.flatten() }, 400)
    const db = c.get('db')
    const col = db.prepare('SELECT * FROM columns WHERE id = ?').get(c.req.param('id')) as any
    if (!col) return c.json({ error: 'not found' }, 404)
    db.transaction(() => {
      if (body.data.name !== undefined) {
        db.prepare('UPDATE columns SET name = ? WHERE id = ?').run(body.data.name, col.id)
      }
      if (body.data.position !== undefined && body.data.position !== col.position) {
        const cols = db
          .prepare('SELECT id FROM columns WHERE board_id = ? AND id != ? ORDER BY position')
          .all(col.board_id, col.id) as { id: number }[]
        cols.splice(body.data.position, 0, { id: col.id })
        const upd = db.prepare('UPDATE columns SET position = ? WHERE id = ?')
        cols.forEach((x, i) => upd.run(i, x.id))
      }
    })()
    return c.json(db.prepare('SELECT * FROM columns WHERE id = ?').get(col.id))
  })

  r.delete('/columns/:id', (c) => {
    const db = c.get('db')
    const col = db.prepare('SELECT * FROM columns WHERE id = ?').get(c.req.param('id'))
    if (!col) return c.json({ error: 'not found' }, 404)
    const count = db
      .prepare('SELECT COUNT(*) AS n FROM cards WHERE column_id = ?')
      .get(c.req.param('id')) as { n: number }
    if (count.n > 0) return c.json({ error: 'column has cards; move them first' }, 409)
    db.prepare('DELETE FROM columns WHERE id = ?').run(c.req.param('id'))
    return c.body(null, 204)
  })

  return r
}
