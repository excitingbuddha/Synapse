import { Hono } from 'hono'
import { z } from 'zod'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import type { Env } from '../app'
import { buildTaskExport } from '../export'
import { publish } from '../realtime/publisher'

const bodySchema = z.object({ force: z.boolean().optional() })

function tasksDir(): string {
  return resolve(process.env.SYNAPSE_TASKS_DIR ?? process.env.AGENT_OPS_TASKS_DIR ?? './opencode-tasks')
}

export function exportRoutes() {
  const r = new Hono<Env>()

  r.post('/cards/:id/export/opencode', async (c) => {
    const body = bodySchema.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) return c.json({ error: body.error.flatten() }, 400)
    const db = c.get('db')
    const id = c.req.param('id')

    const task = buildTaskExport(db, id)
    if (!task) return c.json({ error: 'not found' }, 404)

    const dir = tasksDir()
    const path = resolve(dir, task.filename)
    if (path !== dir + sep + task.filename) {
      return c.json({ error: 'invalid task path' }, 400)
    }

    mkdirSync(dir, { recursive: true })

    if (existsSync(path) && body.data.force !== true) {
      return c.json({ error: 'task file already exists; pass force:true to overwrite', path }, 409)
    }

    writeFileSync(path, task.content, 'utf8')

    db.prepare("DELETE FROM card_links WHERE card_id = ? AND type = 'opencode-task'").run(id)
    const max = db
      .prepare('SELECT COALESCE(MAX(position), -1) AS m FROM card_links WHERE card_id = ?')
      .get(id) as { m: number }
    const info = db
      .prepare('INSERT INTO card_links (card_id, label, url, type, position) VALUES (?, ?, ?, ?, ?)')
      .run(id, task.filename, path, 'opencode-task', max.m + 1)
    const link = db.prepare('SELECT * FROM card_links WHERE id = ?').get(info.lastInsertRowid)

    const titleEscaped = task.sessionTitle.replace(/'/g, "'\\''")
    const command = `cd ${task.cwd}\nprintf '\\033]0;%s\\007' '${titleEscaped}'\nopencode`

    const card = db.prepare('SELECT board_id FROM cards WHERE id = ?').get(id) as any
    publish('OpenCodeExported', { boardId: card?.board_id, cardId: id, filename: task.filename, link })

    return c.json({ path, filename: task.filename, command, sessionTitle: task.sessionTitle, link }, 201)
  })

  return r
}
