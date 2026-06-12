import { Hono } from 'hono'
import { z } from 'zod'
import type { Env } from '../app'
import type { DB } from '../db'
import { publish } from '../realtime/publisher'

const createSchema = z.object({
  name: z.string().min(1),
  agent_type: z.string().optional(),
  model: z.string().optional(),
  environment: z.string().optional(),
  default_working_dir: z.string().optional(),
  notes: z.string().optional(),
  active: z.boolean().optional(),
})
const patchSchema = createSchema.partial()

const registerSchema = z.object({
  name: z.string(),
  agent_type: z.string().optional(),
  model: z.string().optional(),
  environment: z.string().optional(),
  default_working_dir: z.string().optional(),
  notes: z.string().optional(),
})

export type RegisterWorkerInput = z.infer<typeof registerSchema>

export function registerWorker(db: DB, input: RegisterWorkerInput): { worker: any; created: boolean } {
  const name = input.name.trim()
  if (!name) throw new Error('name is required')

  return db.transaction(() => {
    const existing = db
      .prepare('SELECT * FROM workers WHERE name = ? ORDER BY id LIMIT 1')
      .get(name)
    if (existing) return { worker: existing, created: false }

    const info = db
      .prepare(
        'INSERT INTO workers(name, agent_type, model, environment, default_working_dir, notes, active) VALUES(?, ?, ?, ?, ?, ?, 1)'
      )
      .run(
        name,
        input.agent_type ?? '',
        input.model ?? '',
        input.environment ?? '',
        input.default_working_dir ?? '',
        input.notes ?? ''
      )
    const worker = db.prepare('SELECT * FROM workers WHERE id = ?').get(info.lastInsertRowid)
    return { worker, created: true }
  })()
}

const FIELDS = ['name', 'agent_type', 'model', 'environment', 'default_working_dir', 'notes'] as const

export function workersRoutes() {
  const r = new Hono<Env>()

  r.get('/workers', (c) =>
    c.json(
      c.get('db')
        .prepare("SELECT * FROM workers ORDER BY active DESC, updated_at DESC, name")
        .all()
    )
  )

  r.post('/workers', async (c) => {
    const body = createSchema.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) return c.json({ error: body.error.flatten() }, 400)
    const d = body.data
    const info = c.get('db').prepare(`
      INSERT INTO workers (name, agent_type, model, environment, default_working_dir, notes, active)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(d.name, d.agent_type ?? '', d.model ?? '', d.environment ?? '',
      d.default_working_dir ?? '', d.notes ?? '', d.active === false ? 0 : 1)
    const worker = c.get('db').prepare('SELECT * FROM workers WHERE id = ?').get(info.lastInsertRowid)
    publish('WorkerUpdated', { worker })
    return c.json(worker, 201)
  })

  r.post('/workers/register', async (c) => {
    const parsed = registerSchema.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) return c.json({ error: 'invalid body' }, 400)
    if (!parsed.data.name.trim()) return c.json({ error: 'name is required' }, 400)
    const db = c.get('db')
    const result = registerWorker(db, parsed.data)
    if (result.created) publish('WorkerUpdated', { worker: result.worker })
    return c.json(result, 200)
  })

  r.patch('/workers/:id', async (c) => {
    const body = patchSchema.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) return c.json({ error: body.error.flatten() }, 400)
    const db = c.get('db')
    const w = db.prepare('SELECT * FROM workers WHERE id = ?').get(c.req.param('id')) as any
    if (!w) return c.json({ error: 'not found' }, 404)
    const merged = { ...w, ...body.data }
    const active = typeof merged.active === 'boolean' ? (merged.active ? 1 : 0) : merged.active
    db.prepare(`
      UPDATE workers SET ${FIELDS.map((f) => `${f} = ?`).join(', ')}, active = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(...FIELDS.map((f) => merged[f]), active, w.id)
    const worker = db.prepare('SELECT * FROM workers WHERE id = ?').get(w.id)
    publish('WorkerUpdated', { worker })
    return c.json(worker)
  })

  r.delete('/workers/:id', (c) => {
    c.get('db').prepare('DELETE FROM workers WHERE id = ?').run(c.req.param('id'))
    publish('WorkerUpdated', { workerId: c.req.param('id'), deleted: true })
    return c.body(null, 204)
  })

  return r
}
