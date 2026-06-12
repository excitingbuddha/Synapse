import { Hono } from 'hono'
import { z } from 'zod'
import type { Env } from '../app'
import { renderPrompt } from '../prompt'
import { buildTicket } from '../ticket'
import { publish } from '../realtime/publisher'

const patchSchema = z.object({ promptFrozen: z.string() })

export function promptRoutes() {
  const r = new Hono<Env>()

  r.get('/cards/:id/prompt', (c) => {
    const db = c.get('db')
    const card = db.prepare('SELECT * FROM cards WHERE id = ?').get(c.req.param('id')) as any
    if (!card) return c.json({ error: 'not found' }, 404)
    const live = renderPrompt(db, card.id)!
    if (card.prompt_frozen === null) {
      return c.json({ rendered: live.rendered, status: 'live' })
    }
    const status = card.prompt_frozen_hash === live.hash ? 'frozen' : 'stale'
    return c.json({ rendered: card.prompt_frozen, status, live: live.rendered })
  })

  r.get('/cards/:id/prompt/ticket', (c) => {
    const db = c.get('db')
    const ticket = buildTicket(db, c.req.param('id'))
    if (ticket === null) return c.json({ error: 'not found' }, 404)
    return c.json({ ticket })
  })

  r.post('/cards/:id/prompt/freeze', (c) => {
    const db = c.get('db')
    const card = db.prepare('SELECT * FROM cards WHERE id = ?').get(c.req.param('id')) as any
    if (!card) return c.json({ error: 'not found' }, 404)
    if (card.prompt_frozen !== null && c.req.query('force') !== 'true') {
      return c.json({ error: 'already frozen; use ?force=true to overwrite' }, 409)
    }
    const wasFrozen = card.prompt_frozen !== null
    const live = renderPrompt(db, card.id)!
    db.prepare('UPDATE cards SET prompt_frozen = ?, prompt_frozen_hash = ? WHERE id = ?')
      .run(live.rendered, live.hash, card.id)
    publish(wasFrozen ? 'PromptRegenerated' : 'PromptFrozen', { boardId: card.board_id, cardId: card.id })
    return c.json({ rendered: live.rendered, status: 'frozen' })
  })

  r.patch('/cards/:id/prompt', async (c) => {
    const body = patchSchema.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) return c.json({ error: body.error.flatten() }, 400)
    const db = c.get('db')
    const card = db.prepare('SELECT * FROM cards WHERE id = ?').get(c.req.param('id')) as any
    if (!card) return c.json({ error: 'not found' }, 404)
    if (card.prompt_frozen === null) return c.json({ error: 'prompt is not frozen' }, 409)
    db.prepare('UPDATE cards SET prompt_frozen = ? WHERE id = ?')
      .run(body.data.promptFrozen, card.id)
    publish('CardUpdated', { boardId: card.board_id, cardId: card.id })
    return c.json({ rendered: body.data.promptFrozen, status: 'frozen' })
  })

  r.delete('/cards/:id/prompt', (c) => {
    const db = c.get('db')
    const card = db.prepare('SELECT * FROM cards WHERE id = ?').get(c.req.param('id')) as any
    if (!card) return c.json({ error: 'not found' }, 404)
    db.prepare('UPDATE cards SET prompt_frozen = NULL, prompt_frozen_hash = NULL WHERE id = ?')
      .run(card.id)
    publish('CardUpdated', { boardId: card.board_id, cardId: card.id })
    return c.body(null, 204)
  })

  return r
}
