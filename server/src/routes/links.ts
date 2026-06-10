import { Hono } from 'hono'
import { z } from 'zod'
import type { Env } from '../app'

const createSchema = z.object({
  label: z.string().min(1),
  url: z.string().min(1),
  type: z.string().nullable().optional(),
})
const patchSchema = createSchema.partial()

export function linksRoutes() {
  const r = new Hono<Env>()

  r.post('/cards/:id/links', async (c) => {
    const body = createSchema.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) return c.json({ error: body.error.flatten() }, 400)
    const db = c.get('db')
    const card = db.prepare('SELECT id FROM cards WHERE id = ?').get(c.req.param('id'))
    if (!card) return c.json({ error: 'not found' }, 404)
    const max = db
      .prepare('SELECT COALESCE(MAX(position), -1) AS m FROM card_links WHERE card_id = ?')
      .get(c.req.param('id')) as { m: number }
    const info = db
      .prepare('INSERT INTO card_links (card_id, label, url, type, position) VALUES (?, ?, ?, ?, ?)')
      .run(c.req.param('id'), body.data.label, body.data.url, body.data.type ?? null, max.m + 1)
    return c.json(db.prepare('SELECT * FROM card_links WHERE id = ?').get(info.lastInsertRowid), 201)
  })

  r.patch('/links/:id', async (c) => {
    const body = patchSchema.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) return c.json({ error: body.error.flatten() }, 400)
    const db = c.get('db')
    const link = db.prepare('SELECT * FROM card_links WHERE id = ?').get(c.req.param('id')) as any
    if (!link) return c.json({ error: 'not found' }, 404)
    const merged = { ...link, ...body.data }
    db.prepare('UPDATE card_links SET label = ?, url = ?, type = ? WHERE id = ?')
      .run(merged.label, merged.url, merged.type, link.id)
    return c.json(db.prepare('SELECT * FROM card_links WHERE id = ?').get(link.id))
  })

  r.delete('/links/:id', (c) => {
    c.get('db').prepare('DELETE FROM card_links WHERE id = ?').run(c.req.param('id'))
    return c.body(null, 204)
  })

  return r
}
