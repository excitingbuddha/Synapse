import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDb, type DB } from '../src/db'
import { createApp } from '../src/app'
import { slugify } from '../src/export'

let db: DB
let app: ReturnType<typeof createApp>
let cardId: number
let tasksDir: string

const json = (r: Response) => r.json() as Promise<any>
const post = (path: string, body?: any) =>
  app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  })

beforeEach(async () => {
  tasksDir = mkdtempSync(join(tmpdir(), 'synapse-tasks-'))
  process.env.SYNAPSE_TASKS_DIR = tasksDir
  db = createDb(':memory:')
  app = createApp(db)
  const b = await json(await post('/api/boards', { name: 'A' }))
  const cols = (await json(await app.request(`/api/boards/${b.id}`))).columns
  const card = await json(await post(`/api/boards/${b.id}/cards`, {
    title: 'Fix odds feed', columnId: cols[0].id, repo: 'excitingbuddha/synapse', branch: 'fix/odds',
    goal: 'Stop dropping ticks', context: 'Ticks vanish under load',
    acceptance_criteria: 'No dropped ticks', constraints: 'No new deps',
  }))
  cardId = card.id
})

afterEach(() => {
  delete process.env.SYNAPSE_TASKS_DIR
  rmSync(tasksDir, { recursive: true, force: true })
})

describe('opencode export', () => {
  it('writes a task file and returns path/filename/command', async () => {
    const r = await post(`/api/cards/${cardId}/export/opencode`)
    expect(r.status).toBe(201)
    const res = await json(r)
    expect(res.filename).toBe(`${cardId}-fix-odds-feed.md`)
    expect(res.path).toBe(join(tasksDir, res.filename))
    expect(existsSync(res.path)).toBe(true)
    expect(res.command).toContain('cd excitingbuddha/synapse')
    expect(res.command).toContain('opencode')
    const content = readFileSync(res.path, 'utf8')
    expect(content).toContain('# Fix odds feed')
    expect(content).toContain('## Prompt')
    expect(content).toContain('Ticks vanish under load')
  })

  it('uses frozen prompt when present', async () => {
    await post(`/api/cards/${cardId}/prompt/freeze`)
    await app.request(`/api/cards/${cardId}/prompt`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ promptFrozen: 'FROZEN-PROMPT-BODY' }),
    })
    const res = await json(await post(`/api/cards/${cardId}/export/opencode`))
    expect(readFileSync(res.path, 'utf8')).toContain('FROZEN-PROMPT-BODY')
  })

  it('prefers worker.default_working_dir for command', async () => {
    const w = await json(await post('/api/workers', {
      name: 'oc', agent_type: 'opencode', default_working_dir: '/home/me/feed',
    }))
    await app.request(`/api/cards/${cardId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ worker_id: w.id }),
    })
    const res = await json(await post(`/api/cards/${cardId}/export/opencode`))
    expect(res.command).toContain('cd /home/me/feed')
    expect(res.command).toContain('opencode')
  })

  it('sets a session title with worker name and task title', async () => {
    const w = await json(await post('/api/workers', {
      name: 'Feed Pipeline Agent', agent_type: 'opencode', default_working_dir: '/home/me/feed',
    }))
    await app.request(`/api/cards/${cardId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ worker_id: w.id }),
    })
    const res = await json(await post(`/api/cards/${cardId}/export/opencode`))
    expect(res.sessionTitle).toBe('Feed Pipeline Agent | Fix odds feed')
    expect(res.command).toContain('Feed Pipeline Agent | Fix odds feed')
  })

  it('falls back to OC when no worker is assigned for session title', async () => {
    const res = await json(await post(`/api/cards/${cardId}/export/opencode`))
    expect(res.sessionTitle).toBe('OC | Fix odds feed')
  })

  it('inserts an opencode-task card link', async () => {
    await post(`/api/cards/${cardId}/export/opencode`)
    const card = await json(await app.request(`/api/cards/${cardId}`))
    const taskLinks = card.links.filter((l: any) => l.type === 'opencode-task')
    expect(taskLinks).toHaveLength(1)
    expect(taskLinks[0].label).toBe(`${cardId}-fix-odds-feed.md`)
  })

  it('re-export replaces the prior opencode-task link (no duplicates)', async () => {
    await post(`/api/cards/${cardId}/export/opencode`)
    await post(`/api/cards/${cardId}/export/opencode`, { force: true })
    const card = await json(await app.request(`/api/cards/${cardId}`))
    expect(card.links.filter((l: any) => l.type === 'opencode-task')).toHaveLength(1)
  })

  it('refuses to overwrite existing file without force → 409', async () => {
    await post(`/api/cards/${cardId}/export/opencode`)
    const r = await post(`/api/cards/${cardId}/export/opencode`)
    expect(r.status).toBe(409)
    const res = await json(r)
    expect(res.path).toBe(join(tasksDir, `${cardId}-fix-odds-feed.md`))
  })

  it('overwrites with force:true → 201', async () => {
    await post(`/api/cards/${cardId}/export/opencode`)
    const r = await post(`/api/cards/${cardId}/export/opencode`, { force: true })
    expect(r.status).toBe(201)
  })

  it('slugifies unsafe titles and stays within tasks dir', async () => {
    const b = await json(await post('/api/boards', { name: 'B' }))
    const cols = (await json(await app.request(`/api/boards/${b.id}`))).columns
    const card = await json(await post(`/api/boards/${b.id}/cards`, {
      title: '../../etc/passwd hack!', columnId: cols[0].id,
    }))
    const res = await json(await post(`/api/cards/${card.id}/export/opencode`))
    expect(res.filename).toBe(`${card.id}-etc-passwd-hack.md`)
    expect(res.path.startsWith(tasksDir)).toBe(true)
  })

  it('404 for unknown card', async () => {
    expect((await post('/api/cards/99999/export/opencode')).status).toBe(404)
  })

  it('slugify handles empty/symbol-only titles', () => {
    expect(slugify('')).toBe('card')
    expect(slugify('!!!')).toBe('card')
    expect(slugify('Hello World')).toBe('hello-world')
  })
})
