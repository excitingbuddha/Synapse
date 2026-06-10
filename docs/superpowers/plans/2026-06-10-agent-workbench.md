# Agent Workbench Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Local-first Trello-like board for managing AI coding agent tasks with prompt generation.

**Architecture:** npm workspace monorepo. `server/` = Hono + better-sqlite3 REST API on 127.0.0.1:3001. `web/` = Vite + React SPA proxying `/api` to the server. Plain SQL, no ORM. Prompt rendering server-side with freeze/stale lifecycle via content hash.

**Tech Stack:** TypeScript, Hono, better-sqlite3, zod, Vitest, React 18, Vite, dnd-kit, react-router-dom.

**Spec:** `docs/superpowers/specs/2026-06-10-agent-workbench-design.md`

---

### Task 1: Workspace scaffolding

**Files:**
- Create: `package.json` (root), `server/package.json`, `server/tsconfig.json`, `web/` (via Vite scaffold)

- [ ] **Step 1: Root package.json**

```json
{
  "name": "agent-ops",
  "private": true,
  "workspaces": ["server", "web"],
  "scripts": {
    "dev": "npm run dev --workspace=server & npm run dev --workspace=web & wait",
    "test": "npm test --workspace=server"
  }
}
```

- [ ] **Step 2: Server package**

`server/package.json`:

```json
{
  "name": "server",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "tsx watch src/index.ts",
    "test": "vitest run"
  },
  "dependencies": {
    "@hono/node-server": "^1.13.0",
    "better-sqlite3": "^11.5.0",
    "hono": "^4.6.0",
    "zod": "^3.23.0"
  },
  "devDependencies": {
    "@types/better-sqlite3": "^7.6.11",
    "@types/node": "^22.0.0",
    "tsx": "^4.19.0",
    "typescript": "^5.6.0",
    "vitest": "^2.1.0"
  }
}
```

`server/tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "skipLibCheck": true,
    "types": ["node"]
  },
  "include": ["src", "test"]
}
```

- [ ] **Step 3: Scaffold web with Vite**

Run: `npm create vite@latest web -- --template react-ts`
Then add deps: `npm install --workspace=web @dnd-kit/core @dnd-kit/sortable react-router-dom`

- [ ] **Step 4: Vite proxy**

`web/vite.config.ts`:

```ts
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: { '/api': 'http://127.0.0.1:3001' },
  },
})
```

- [ ] **Step 5: Install everything and verify**

Run: `npm install`
Expected: no errors, workspaces linked.

- [ ] **Step 6: Commit**

```bash
git add package.json server web package-lock.json
git commit -m "chore: scaffold npm workspace with server and web packages"
```

---

### Task 2: Database module

**Files:**
- Create: `server/src/db.ts`
- Test: `server/test/db.test.ts`

- [ ] **Step 1: Write failing test**

`server/test/db.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { createDb } from '../src/db'

describe('createDb', () => {
  it('bootstraps schema and seeds nothing', () => {
    const db = createDb(':memory:')
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .all()
      .map((r: any) => r.name)
    expect(tables).toEqual(
      expect.arrayContaining(['boards', 'columns', 'cards', 'card_links', 'workers'])
    )
  })

  it('enforces foreign keys', () => {
    const db = createDb(':memory:')
    expect(() =>
      db.prepare("INSERT INTO columns (board_id, name, position) VALUES (999, 'x', 0)").run()
    ).toThrow()
  })
})
```

- [ ] **Step 2: Run test, verify failure**

Run: `npm test --workspace=server`
Expected: FAIL — cannot find `../src/db`.

- [ ] **Step 3: Implement db.ts**

`server/src/db.ts`:

```ts
import Database from 'better-sqlite3'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

export const DEFAULT_TEMPLATE = `# Task: {{title}}

## Repo
{{repo}} (branch: {{branch}})

## Goal
{{goal}}

## Context
{{context}}

## Acceptance Criteria
{{acceptance_criteria}}

## Constraints
{{constraints}}

## Worker Profile
{{worker_profile}}

## Expected Output
{{expected_output}}

## Do NOT
{{do_not_do}}
`

export type DB = Database.Database

export function createDb(path: string): DB {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new Database(path)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  db.exec(`
    CREATE TABLE IF NOT EXISTS boards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      prompt_template TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS columns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      position INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS workers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      agent_type TEXT NOT NULL DEFAULT '',
      model TEXT NOT NULL DEFAULT '',
      environment TEXT NOT NULL DEFAULT '',
      default_working_dir TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS cards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      column_id INTEGER NOT NULL REFERENCES columns(id),
      position INTEGER NOT NULL,
      title TEXT NOT NULL,
      repo TEXT NOT NULL DEFAULT '',
      branch TEXT NOT NULL DEFAULT '',
      goal TEXT NOT NULL DEFAULT '',
      context TEXT NOT NULL DEFAULT '',
      acceptance_criteria TEXT NOT NULL DEFAULT '',
      constraints TEXT NOT NULL DEFAULT '',
      expected_output TEXT NOT NULL DEFAULT '',
      do_not_do TEXT NOT NULL DEFAULT '',
      priority TEXT NOT NULL DEFAULT 'med' CHECK (priority IN ('low','med','high','urgent')),
      worker_id INTEGER REFERENCES workers(id) ON DELETE SET NULL,
      pr_url TEXT NOT NULL DEFAULT '',
      pr_status TEXT,
      pr_number INTEGER,
      prompt_frozen TEXT,
      prompt_frozen_hash TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS card_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      url TEXT NOT NULL,
      type TEXT,
      position INTEGER NOT NULL DEFAULT 0
    );
  `)
  return db
}

export const DEFAULT_COLUMNS = ['Backlog', 'Ready', 'In Progress', 'Needs Review', 'Blocked', 'Done']
```

- [ ] **Step 4: Run test, verify pass**

Run: `npm test --workspace=server`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/db.ts server/test/db.test.ts
git commit -m "feat: sqlite schema bootstrap with default template"
```

---

### Task 3: App factory + boards & columns routes

**Files:**
- Create: `server/src/app.ts`, `server/src/routes/boards.ts`, `server/src/routes/columns.ts`
- Test: `server/test/boards.test.ts`

The app factory takes a DB instance so tests can inject `:memory:`.

- [ ] **Step 1: Write failing tests**

`server/test/boards.test.ts`:

```ts
import { describe, it, expect, beforeEach } from 'vitest'
import { createDb, type DB } from '../src/db'
import { createApp } from '../src/app'

let db: DB
let app: ReturnType<typeof createApp>

beforeEach(() => {
  db = createDb(':memory:')
  app = createApp(db)
})

const json = (r: Response) => r.json() as Promise<any>

describe('boards', () => {
  it('creates a board with default columns and template', async () => {
    const res = await app.request('/api/boards', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Feed API' }),
    })
    expect(res.status).toBe(201)
    const board = await json(res)
    expect(board.name).toBe('Feed API')
    expect(board.prompt_template).toContain('{{title}}')

    const cols = await json(await app.request(`/api/boards/${board.id}`))
    expect(cols.columns.map((c: any) => c.name)).toEqual([
      'Backlog', 'Ready', 'In Progress', 'Needs Review', 'Blocked', 'Done',
    ])
  })

  it('lists, renames, deletes boards', async () => {
    const b = await json(await app.request('/api/boards', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'A' }),
    }))
    let list = await json(await app.request('/api/boards'))
    expect(list).toHaveLength(1)

    const patched = await json(await app.request(`/api/boards/${b.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'B' }),
    }))
    expect(patched.name).toBe('B')

    await app.request(`/api/boards/${b.id}`, { method: 'DELETE' })
    list = await json(await app.request('/api/boards'))
    expect(list).toHaveLength(0)
  })

  it('404s on missing board', async () => {
    const res = await app.request('/api/boards/999')
    expect(res.status).toBe(404)
  })
})

describe('columns', () => {
  it('adds, renames, reorders columns', async () => {
    const b = await json(await app.request('/api/boards', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'A' }),
    }))
    const col = await json(await app.request(`/api/boards/${b.id}/columns`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'QA' }),
    }))
    expect(col.position).toBe(6)

    const renamed = await json(await app.request(`/api/columns/${col.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'QA2', position: 0 }),
    }))
    expect(renamed.name).toBe('QA2')

    const board = await json(await app.request(`/api/boards/${b.id}`))
    expect(board.columns[0].name).toBe('QA2')
  })

  it('blocks deleting a column that has cards', async () => {
    const b = await json(await app.request('/api/boards', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'A' }),
    }))
    const board = await json(await app.request(`/api/boards/${b.id}`))
    const colId = board.columns[0].id
    await app.request(`/api/boards/${b.id}/cards`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'T', columnId: colId }),
    })
    const res = await app.request(`/api/columns/${colId}`, { method: 'DELETE' })
    expect(res.status).toBe(409)
  })

  it('deletes an empty column', async () => {
    const b = await json(await app.request('/api/boards', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'A' }),
    }))
    const board = await json(await app.request(`/api/boards/${b.id}`))
    const res = await app.request(`/api/columns/${board.columns[5].id}`, { method: 'DELETE' })
    expect(res.status).toBe(204)
  })
})
```

- [ ] **Step 2: Run tests, verify failure**

Run: `npm test --workspace=server`
Expected: FAIL — cannot find `../src/app`.

- [ ] **Step 3: Implement app factory**

`server/src/app.ts`:

```ts
import { Hono } from 'hono'
import type { DB } from './db'
import { boardsRoutes } from './routes/boards'
import { columnsRoutes } from './routes/columns'
import { cardsRoutes } from './routes/cards'
import { promptRoutes } from './routes/prompt'
import { linksRoutes } from './routes/links'
import { workersRoutes } from './routes/workers'

export type Env = { Variables: { db: DB } }

export function createApp(db: DB) {
  const app = new Hono<Env>()
  app.use('*', async (c, next) => {
    c.set('db', db)
    await next()
  })
  app.route('/api', boardsRoutes())
  app.route('/api', columnsRoutes())
  app.route('/api', cardsRoutes())
  app.route('/api', promptRoutes())
  app.route('/api', linksRoutes())
  app.route('/api', workersRoutes())
  app.onError((err, c) => {
    console.error(err)
    return c.json({ error: 'internal error' }, 500)
  })
  return app
}
```

(Stub the not-yet-written route modules with `export function cardsRoutes() { return new Hono<Env>() }` etc. so this compiles; they're implemented in later tasks.)

`server/src/routes/boards.ts`:

```ts
import { Hono } from 'hono'
import { z } from 'zod'
import type { Env } from '../app'
import { DEFAULT_COLUMNS, DEFAULT_TEMPLATE } from '../db'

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
    return c.json(db.prepare('SELECT * FROM boards WHERE id = ?').get(c.req.param('id')))
  })

  r.delete('/boards/:id', (c) => {
    c.get('db').prepare('DELETE FROM boards WHERE id = ?').run(c.req.param('id'))
    return c.body(null, 204)
  })

  return r
}
```

`server/src/routes/columns.ts`:

```ts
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
```

- [ ] **Step 4: Run tests, verify pass**

Run: `npm test --workspace=server`
Expected: boards tests PASS (the card-creation test in "blocks deleting" needs Task 4's cards route — if it fails on that one test, proceed to Task 4 then re-run; all others must pass).

- [ ] **Step 5: Commit**

```bash
git add server/src
git commit -m "feat: boards and columns routes with default column seeding"
```

---

### Task 4: Cards routes (CRUD + move)

**Files:**
- Create: `server/src/routes/cards.ts`
- Test: `server/test/cards.test.ts`

- [ ] **Step 1: Write failing tests**

`server/test/cards.test.ts`:

```ts
import { describe, it, expect, beforeEach } from 'vitest'
import { createDb, type DB } from '../src/db'
import { createApp } from '../src/app'

let db: DB
let app: ReturnType<typeof createApp>
let boardId: number
let cols: any[]

const json = (r: Response) => r.json() as Promise<any>
const post = (path: string, body: any) =>
  app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

beforeEach(async () => {
  db = createDb(':memory:')
  app = createApp(db)
  const b = await json(await post('/api/boards', { name: 'A' }))
  boardId = b.id
  cols = (await json(await app.request(`/api/boards/${boardId}`))).columns
})

describe('cards', () => {
  it('creates card with defaults and lists grouped by column', async () => {
    const res = await post(`/api/boards/${boardId}/cards`, {
      title: 'Fix feed', columnId: cols[0].id,
    })
    expect(res.status).toBe(201)
    const card = await json(res)
    expect(card.priority).toBe('med')
    expect(card.position).toBe(0)

    const list = await json(await app.request(`/api/boards/${boardId}/cards`))
    expect(list[0].column_id).toBe(cols[0].id)
  })

  it('rejects invalid priority', async () => {
    const res = await post(`/api/boards/${boardId}/cards`, {
      title: 'X', columnId: cols[0].id, priority: 'mega',
    })
    expect(res.status).toBe(400)
  })

  it('updates fields and bumps updated_at', async () => {
    const card = await json(await post(`/api/boards/${boardId}/cards`, {
      title: 'X', columnId: cols[0].id,
    }))
    const patched = await json(await app.request(`/api/cards/${card.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ repo: 'betikake/feed-api', priority: 'high' }),
    }))
    expect(patched.repo).toBe('betikake/feed-api')
    expect(patched.priority).toBe('high')
  })

  it('moves card across columns and renumbers positions', async () => {
    const c1 = await json(await post(`/api/boards/${boardId}/cards`, { title: 'a', columnId: cols[0].id }))
    const c2 = await json(await post(`/api/boards/${boardId}/cards`, { title: 'b', columnId: cols[0].id }))
    const c3 = await json(await post(`/api/boards/${boardId}/cards`, { title: 'c', columnId: cols[0].id }))

    await post(`/api/cards/${c3.id}/move`, { columnId: cols[1].id, position: 0 })
    await post(`/api/cards/${c1.id}/move`, { columnId: cols[0].id, position: 1 })

    const list = await json(await app.request(`/api/boards/${boardId}/cards`))
    const col0 = list.filter((x: any) => x.column_id === cols[0].id)
    const col1 = list.filter((x: any) => x.column_id === cols[1].id)
    expect(col0.map((x: any) => x.title)).toEqual(['b', 'a'])
    expect(col0.map((x: any) => x.position)).toEqual([0, 1])
    expect(col1.map((x: any) => x.title)).toEqual(['c'])
  })

  it('deletes a card', async () => {
    const card = await json(await post(`/api/boards/${boardId}/cards`, { title: 'X', columnId: cols[0].id }))
    const res = await app.request(`/api/cards/${card.id}`, { method: 'DELETE' })
    expect(res.status).toBe(204)
  })

  it('404s on unknown card', async () => {
    expect((await app.request('/api/cards/999')).status).toBe(404)
  })
})
```

- [ ] **Step 2: Run tests, verify failure**

Run: `npm test --workspace=server`
Expected: cards tests FAIL (stub route returns 404).

- [ ] **Step 3: Implement cards routes**

`server/src/routes/cards.ts`:

```ts
import { Hono } from 'hono'
import { z } from 'zod'
import type { Env } from '../app'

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
})

const patchSchema = createSchema.partial().omit({ columnId: true })

const moveSchema = z.object({
  columnId: z.number().int(),
  position: z.number().int().min(0),
})

const FIELDS = [
  'title', 'repo', 'branch', 'goal', 'context', 'acceptance_criteria',
  'constraints', 'expected_output', 'do_not_do', 'priority', 'worker_id', 'pr_url',
] as const

function renumber(db: Env['Variables']['db'], columnId: number) {
  const rows = db
    .prepare('SELECT id FROM cards WHERE column_id = ? ORDER BY position')
    .all(columnId) as { id: number }[]
  const upd = db.prepare('UPDATE cards SET position = ? WHERE id = ?')
  rows.forEach((r, i) => upd.run(i, r.id))
}

export function cardsRoutes() {
  const r = new Hono<Env>()

  r.get('/boards/:id/cards', (c) => {
    const rows = c.get('db')
      .prepare('SELECT * FROM cards WHERE board_id = ? ORDER BY column_id, position')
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
    const max = db
      .prepare('SELECT COALESCE(MAX(position), -1) AS m FROM cards WHERE column_id = ?')
      .get(body.data.columnId) as { m: number }
    const d = body.data
    const info = db.prepare(`
      INSERT INTO cards (board_id, column_id, position, title, repo, branch, goal, context,
        acceptance_criteria, constraints, expected_output, do_not_do, priority, worker_id, pr_url)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      c.req.param('id'), d.columnId, max.m + 1, d.title, d.repo ?? '', d.branch ?? '',
      d.goal ?? '', d.context ?? '', d.acceptance_criteria ?? '', d.constraints ?? '',
      d.expected_output ?? '', d.do_not_do ?? '', d.priority ?? 'med',
      d.worker_id ?? null, d.pr_url ?? ''
    )
    return c.json(db.prepare('SELECT * FROM cards WHERE id = ?').get(info.lastInsertRowid), 201)
  })

  r.get('/cards/:id', (c) => {
    const db = c.get('db')
    const card = db.prepare('SELECT * FROM cards WHERE id = ?').get(c.req.param('id'))
    if (!card) return c.json({ error: 'not found' }, 404)
    const links = db
      .prepare('SELECT * FROM card_links WHERE card_id = ? ORDER BY position')
      .all(c.req.param('id'))
    return c.json({ ...card, links })
  })

  r.patch('/cards/:id', async (c) => {
    const body = patchSchema.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) return c.json({ error: body.error.flatten() }, 400)
    const db = c.get('db')
    const card = db.prepare('SELECT * FROM cards WHERE id = ?').get(c.req.param('id')) as any
    if (!card) return c.json({ error: 'not found' }, 404)
    const merged = { ...card, ...body.data }
    db.prepare(`
      UPDATE cards SET ${FIELDS.map((f) => `${f} = ?`).join(', ')}, updated_at = datetime('now')
      WHERE id = ?
    `).run(...FIELDS.map((f) => merged[f]), card.id)
    return c.json(db.prepare('SELECT * FROM cards WHERE id = ?').get(card.id))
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
    return c.json(db.prepare('SELECT * FROM cards WHERE id = ?').get(card.id))
  })

  r.delete('/cards/:id', (c) => {
    const db = c.get('db')
    const card = db.prepare('SELECT * FROM cards WHERE id = ?').get(c.req.param('id')) as any
    if (!card) return c.json({ error: 'not found' }, 404)
    db.transaction(() => {
      db.prepare('DELETE FROM cards WHERE id = ?').run(card.id)
      renumber(db, card.column_id)
    })()
    return c.body(null, 204)
  })

  return r
}
```

- [ ] **Step 4: Run tests, verify pass**

Run: `npm test --workspace=server`
Expected: all tests PASS (including Task 3's column-delete guard).

- [ ] **Step 5: Commit**

```bash
git add server/src/routes/cards.ts server/test/cards.test.ts
git commit -m "feat: cards CRUD and move with position renumbering"
```

---

### Task 5: Prompt rendering + freeze lifecycle

**Files:**
- Create: `server/src/prompt.ts`, `server/src/routes/prompt.ts`
- Test: `server/test/prompt.test.ts`

- [ ] **Step 1: Write failing tests**

`server/test/prompt.test.ts`:

```ts
import { describe, it, expect, beforeEach } from 'vitest'
import { createDb, type DB } from '../src/db'
import { createApp } from '../src/app'

let db: DB
let app: ReturnType<typeof createApp>
let cardId: number

const json = (r: Response) => r.json() as Promise<any>
const post = (path: string, body?: any) =>
  app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  })

beforeEach(async () => {
  db = createDb(':memory:')
  app = createApp(db)
  const b = await json(await post('/api/boards', { name: 'A' }))
  const cols = (await json(await app.request(`/api/boards/${b.id}`))).columns
  const card = await json(await post(`/api/boards/${b.id}/cards`, {
    title: 'Fix odds feed', columnId: cols[0].id, repo: 'betikake/feed', branch: 'fix/odds',
    goal: 'Stop dropping ticks',
  }))
  cardId = card.id
})

describe('prompt lifecycle', () => {
  it('renders live prompt from template + card fields', async () => {
    const res = await json(await app.request(`/api/cards/${cardId}/prompt`))
    expect(res.status).toBe('live')
    expect(res.rendered).toContain('# Task: Fix odds feed')
    expect(res.rendered).toContain('betikake/feed (branch: fix/odds)')
    expect(res.rendered).toContain('_(none)_') // empty fields placeholder
  })

  it('includes worker profile when assigned', async () => {
    const w = await json(await post('/api/workers', {
      name: 'opencode-1', agent_type: 'opencode', model: 'qwen3.6-plus',
    }))
    await app.request(`/api/cards/${cardId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ worker_id: w.id }),
    })
    const res = await json(await app.request(`/api/cards/${cardId}/prompt`))
    expect(res.rendered).toContain('opencode-1')
    expect(res.rendered).toContain('qwen3.6-plus')
  })

  it('freeze → frozen status; edits persist; copy uses frozen', async () => {
    await post(`/api/cards/${cardId}/prompt/freeze`)
    let res = await json(await app.request(`/api/cards/${cardId}/prompt`))
    expect(res.status).toBe('frozen')

    await app.request(`/api/cards/${cardId}/prompt`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ promptFrozen: 'EDITED' }),
    })
    res = await json(await app.request(`/api/cards/${cardId}/prompt`))
    expect(res.rendered).toBe('EDITED')
    expect(res.status).toBe('frozen')
  })

  it('card edit after freeze → stale', async () => {
    await post(`/api/cards/${cardId}/prompt/freeze`)
    await app.request(`/api/cards/${cardId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ goal: 'changed' }),
    })
    const res = await json(await app.request(`/api/cards/${cardId}/prompt`))
    expect(res.status).toBe('stale')
  })

  it('refreeze without force → 409; with force → frozen again', async () => {
    await post(`/api/cards/${cardId}/prompt/freeze`)
    expect((await post(`/api/cards/${cardId}/prompt/freeze`)).status).toBe(409)
    expect((await post(`/api/cards/${cardId}/prompt/freeze?force=true`)).status).toBe(200)
  })

  it('unfreeze returns to live', async () => {
    await post(`/api/cards/${cardId}/prompt/freeze`)
    await app.request(`/api/cards/${cardId}/prompt`, { method: 'DELETE' })
    const res = await json(await app.request(`/api/cards/${cardId}/prompt`))
    expect(res.status).toBe('live')
  })
})
```

- [ ] **Step 2: Run tests, verify failure**

Run: `npm test --workspace=server`
Expected: prompt tests FAIL.

- [ ] **Step 3: Implement prompt module**

`server/src/prompt.ts`:

```ts
import { createHash } from 'node:crypto'
import type { DB } from './db'

export function renderPrompt(db: DB, cardId: number | string): { rendered: string; hash: string } | null {
  const card = db.prepare('SELECT * FROM cards WHERE id = ?').get(cardId) as any
  if (!card) return null
  const board = db.prepare('SELECT * FROM boards WHERE id = ?').get(card.board_id) as any
  const worker = card.worker_id
    ? (db.prepare('SELECT * FROM workers WHERE id = ?').get(card.worker_id) as any)
    : null

  const workerProfile = worker
    ? [
        `Name: ${worker.name}`,
        worker.agent_type && `Agent: ${worker.agent_type}`,
        worker.model && `Model: ${worker.model}`,
        worker.environment && `Environment: ${worker.environment}`,
        worker.default_working_dir && `Working dir: ${worker.default_working_dir}`,
        worker.notes && `Notes: ${worker.notes}`,
      ].filter(Boolean).join('\n')
    : ''

  const values: Record<string, string> = {
    title: card.title,
    repo: card.repo,
    branch: card.branch,
    goal: card.goal,
    context: card.context,
    acceptance_criteria: card.acceptance_criteria,
    constraints: card.constraints,
    expected_output: card.expected_output,
    do_not_do: card.do_not_do,
    priority: card.priority,
    pr_url: card.pr_url,
    worker_profile: workerProfile,
  }

  const rendered = board.prompt_template.replace(
    /\{\{(\w+)\}\}/g,
    (_: string, key: string) => {
      const v = values[key]
      if (v === undefined) return `{{${key}}}`
      return v.trim() === '' ? '_(none)_' : v
    }
  )

  const hash = createHash('sha256')
    .update(JSON.stringify(values) + board.prompt_template)
    .digest('hex')

  return { rendered, hash }
}
```

`server/src/routes/prompt.ts`:

```ts
import { Hono } from 'hono'
import { z } from 'zod'
import type { Env } from '../app'
import { renderPrompt } from '../prompt'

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

  r.post('/cards/:id/prompt/freeze', (c) => {
    const db = c.get('db')
    const card = db.prepare('SELECT * FROM cards WHERE id = ?').get(c.req.param('id')) as any
    if (!card) return c.json({ error: 'not found' }, 404)
    if (card.prompt_frozen !== null && c.req.query('force') !== 'true') {
      return c.json({ error: 'already frozen; use ?force=true to overwrite' }, 409)
    }
    const live = renderPrompt(db, card.id)!
    db.prepare('UPDATE cards SET prompt_frozen = ?, prompt_frozen_hash = ? WHERE id = ?')
      .run(live.rendered, live.hash, card.id)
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
    return c.json({ rendered: body.data.promptFrozen, status: 'frozen' })
  })

  r.delete('/cards/:id/prompt', (c) => {
    const db = c.get('db')
    const card = db.prepare('SELECT * FROM cards WHERE id = ?').get(c.req.param('id')) as any
    if (!card) return c.json({ error: 'not found' }, 404)
    db.prepare('UPDATE cards SET prompt_frozen = NULL, prompt_frozen_hash = NULL WHERE id = ?')
      .run(card.id)
    return c.body(null, 204)
  })

  return r
}
```

Note: the PATCH-prompt route must NOT bump the freeze hash — manual edits keep frozen status; staleness only tracks card/template drift.

- [ ] **Step 4: Run tests, verify pass**

Run: `npm test --workspace=server`
Expected: PASS (worker test needs Task 6's workers route — if only that one fails, finish Task 6 and re-run).

- [ ] **Step 5: Commit**

```bash
git add server/src/prompt.ts server/src/routes/prompt.ts server/test/prompt.test.ts
git commit -m "feat: prompt rendering with freeze/stale lifecycle"
```

---

### Task 6: Workers + links routes, server entrypoint

**Files:**
- Create: `server/src/routes/workers.ts`, `server/src/routes/links.ts`, `server/src/index.ts`
- Test: `server/test/workers.test.ts`

- [ ] **Step 1: Write failing tests**

`server/test/workers.test.ts`:

```ts
import { describe, it, expect, beforeEach } from 'vitest'
import { createDb, type DB } from '../src/db'
import { createApp } from '../src/app'

let db: DB
let app: ReturnType<typeof createApp>

const json = (r: Response) => r.json() as Promise<any>
const post = (path: string, body: any) =>
  app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

beforeEach(() => {
  db = createDb(':memory:')
  app = createApp(db)
})

describe('workers', () => {
  it('CRUD roundtrip', async () => {
    const w = await json(await post('/api/workers', {
      name: 'cc-main', agent_type: 'claude-code', model: 'opus', environment: 'local',
      default_working_dir: '~/code', notes: 'strong at Go',
    }))
    expect(w.active).toBe(1)

    const list = await json(await app.request('/api/workers'))
    expect(list).toHaveLength(1)

    const patched = await json(await app.request(`/api/workers/${w.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ active: false, model: 'sonnet' }),
    }))
    expect(patched.active).toBe(0)
    expect(patched.model).toBe('sonnet')

    expect((await app.request(`/api/workers/${w.id}`, { method: 'DELETE' })).status).toBe(204)
  })

  it('rejects missing name', async () => {
    expect((await post('/api/workers', {})).status).toBe(400)
  })
})

describe('links', () => {
  it('adds, edits, deletes links on a card', async () => {
    const b = await json(await post('/api/boards', { name: 'A' }))
    const cols = (await json(await app.request(`/api/boards/${b.id}`))).columns
    const card = await json(await post(`/api/boards/${b.id}/cards`, { title: 'X', columnId: cols[0].id }))

    const link = await json(await post(`/api/cards/${card.id}/links`, {
      label: 'Design Doc', url: 'https://example.com/doc', type: 'doc',
    }))
    expect(link.position).toBe(0)

    const patched = await json(await app.request(`/api/links/${link.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ label: 'Doc v2' }),
    }))
    expect(patched.label).toBe('Doc v2')

    expect((await app.request(`/api/links/${link.id}`, { method: 'DELETE' })).status).toBe(204)
    const detail = await json(await app.request(`/api/cards/${card.id}`))
    expect(detail.links).toHaveLength(0)
  })
})
```

- [ ] **Step 2: Run tests, verify failure**

Run: `npm test --workspace=server`
Expected: workers/links tests FAIL.

- [ ] **Step 3: Implement workers, links, entrypoint**

`server/src/routes/workers.ts`:

```ts
import { Hono } from 'hono'
import { z } from 'zod'
import type { Env } from '../app'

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

const FIELDS = ['name', 'agent_type', 'model', 'environment', 'default_working_dir', 'notes'] as const

export function workersRoutes() {
  const r = new Hono<Env>()

  r.get('/workers', (c) =>
    c.json(c.get('db').prepare('SELECT * FROM workers ORDER BY name').all())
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
    return c.json(c.get('db').prepare('SELECT * FROM workers WHERE id = ?').get(info.lastInsertRowid), 201)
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
    return c.json(db.prepare('SELECT * FROM workers WHERE id = ?').get(w.id))
  })

  r.delete('/workers/:id', (c) => {
    c.get('db').prepare('DELETE FROM workers WHERE id = ?').run(c.req.param('id'))
    return c.body(null, 204)
  })

  return r
}
```

`server/src/routes/links.ts`:

```ts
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
```

`server/src/index.ts`:

```ts
import { serve } from '@hono/node-server'
import { createDb } from './db'
import { createApp } from './app'

const dbPath = process.env.AGENT_OPS_DB ?? './data/agent-ops.db'
const db = createDb(dbPath)
const app = createApp(db)

serve({ fetch: app.fetch, port: 3001, hostname: '127.0.0.1' }, (info) => {
  console.log(`agent-ops server on http://127.0.0.1:${info.port} (db: ${dbPath})`)
})
```

Also remove any remaining route stubs from Task 3 in `app.ts` — all six route modules are now real.

- [ ] **Step 4: Run full test suite**

Run: `npm test --workspace=server`
Expected: ALL tests PASS (db, boards, cards, prompt, workers/links).

- [ ] **Step 5: Smoke-test the server**

Run: `npm run dev --workspace=server &` then `curl -s http://127.0.0.1:3001/api/boards` → `[]`, then kill it.

- [ ] **Step 6: Commit**

```bash
git add server/src
git commit -m "feat: workers and links routes, server entrypoint"
```

---

### Task 7: Web API client + app shell

**Files:**
- Create: `web/src/api.ts`, `web/src/types.ts`
- Modify: `web/src/App.tsx`, `web/src/main.tsx`, `web/src/index.css` (replace Vite boilerplate)

No unit tests for web (manual testing per spec); each task ends with a build check.

- [ ] **Step 1: Types**

`web/src/types.ts`:

```ts
export type Priority = 'low' | 'med' | 'high' | 'urgent'
export type PromptStatus = 'live' | 'frozen' | 'stale'

export interface Board {
  id: number; name: string; prompt_template: string
  created_at: string; updated_at: string
}
export interface Column {
  id: number; board_id: number; name: string; position: number
}
export interface BoardDetail extends Board { columns: Column[] }
export interface Card {
  id: number; board_id: number; column_id: number; position: number
  title: string; repo: string; branch: string; goal: string; context: string
  acceptance_criteria: string; constraints: string; expected_output: string; do_not_do: string
  priority: Priority; worker_id: number | null
  pr_url: string; pr_status: string | null; pr_number: number | null
  prompt_frozen: string | null; prompt_frozen_hash: string | null
  created_at: string; updated_at: string
}
export interface CardLink {
  id: number; card_id: number; label: string; url: string; type: string | null; position: number
}
export interface CardDetail extends Card { links: CardLink[] }
export interface Worker {
  id: number; name: string; agent_type: string; model: string; environment: string
  default_working_dir: string; notes: string; active: 0 | 1
  created_at: string; updated_at: string
}
export interface PromptResponse { rendered: string; status: PromptStatus; live?: string }
```

- [ ] **Step 2: API client**

`web/src/api.ts`:

```ts
import type { Board, BoardDetail, Card, CardDetail, CardLink, PromptResponse, Worker } from './types'

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    headers: init?.body ? { 'content-type': 'application/json' } : undefined,
    ...init,
  })
  if (!res.ok) throw new Error((await res.json().catch(() => ({})) as any).error ?? `HTTP ${res.status}`)
  return res.status === 204 ? (undefined as T) : res.json()
}

export const api = {
  boards: {
    list: () => req<Board[]>('/boards'),
    get: (id: number) => req<BoardDetail>(`/boards/${id}`),
    create: (name: string) => req<Board>('/boards', { method: 'POST', body: JSON.stringify({ name }) }),
    update: (id: number, data: Partial<Pick<Board, 'name' | 'prompt_template'>>) =>
      req<Board>(`/boards/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
    remove: (id: number) => req<void>(`/boards/${id}`, { method: 'DELETE' }),
  },
  columns: {
    create: (boardId: number, name: string) =>
      req(`/boards/${boardId}/columns`, { method: 'POST', body: JSON.stringify({ name }) }),
    update: (id: number, data: { name?: string; position?: number }) =>
      req(`/columns/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
    remove: (id: number) => req<void>(`/columns/${id}`, { method: 'DELETE' }),
  },
  cards: {
    list: (boardId: number) => req<Card[]>(`/boards/${boardId}/cards`),
    get: (id: number) => req<CardDetail>(`/cards/${id}`),
    create: (boardId: number, data: { title: string; columnId: number } & Partial<Card>) =>
      req<Card>(`/boards/${boardId}/cards`, { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, data: Partial<Card>) =>
      req<Card>(`/cards/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
    move: (id: number, columnId: number, position: number) =>
      req<Card>(`/cards/${id}/move`, { method: 'POST', body: JSON.stringify({ columnId, position }) }),
    remove: (id: number) => req<void>(`/cards/${id}`, { method: 'DELETE' }),
  },
  prompt: {
    get: (cardId: number) => req<PromptResponse>(`/cards/${cardId}/prompt`),
    freeze: (cardId: number, force = false) =>
      req<PromptResponse>(`/cards/${cardId}/prompt/freeze${force ? '?force=true' : ''}`, { method: 'POST' }),
    update: (cardId: number, promptFrozen: string) =>
      req<PromptResponse>(`/cards/${cardId}/prompt`, { method: 'PATCH', body: JSON.stringify({ promptFrozen }) }),
    unfreeze: (cardId: number) => req<void>(`/cards/${cardId}/prompt`, { method: 'DELETE' }),
  },
  links: {
    create: (cardId: number, data: { label: string; url: string; type?: string | null }) =>
      req<CardLink>(`/cards/${cardId}/links`, { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, data: Partial<Pick<CardLink, 'label' | 'url' | 'type'>>) =>
      req<CardLink>(`/links/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
    remove: (id: number) => req<void>(`/links/${id}`, { method: 'DELETE' }),
  },
  workers: {
    list: () => req<Worker[]>('/workers'),
    create: (data: Partial<Worker> & { name: string }) =>
      req<Worker>('/workers', { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, data: Partial<Omit<Worker, 'active'>> & { active?: boolean }) =>
      req<Worker>(`/workers/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
    remove: (id: number) => req<void>(`/workers/${id}`, { method: 'DELETE' }),
  },
}
```

- [ ] **Step 3: App shell with routing**

`web/src/main.tsx`:

```tsx
import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import './index.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>
)
```

`web/src/App.tsx`:

```tsx
import { Route, Routes, Navigate } from 'react-router-dom'
import TopNav from './components/TopNav'
import BoardPage from './components/BoardPage'
import WorkersPage from './components/WorkersPage'
import TemplatePage from './components/TemplatePage'
import HomeRedirect from './components/HomeRedirect'

export default function App() {
  return (
    <div className="app">
      <TopNav />
      <Routes>
        <Route path="/" element={<HomeRedirect />} />
        <Route path="/board/:boardId" element={<BoardPage />} />
        <Route path="/board/:boardId/template" element={<TemplatePage />} />
        <Route path="/workers" element={<WorkersPage />} />
        <Route path="*" element={<Navigate to="/" />} />
      </Routes>
    </div>
  )
}
```

(Stub the four components as `export default function X() { return null }` in `web/src/components/` so the build passes; they're implemented in Tasks 8-10.)

Replace `web/src/index.css` with a minimal clean base (system font stack, neutral grays, no Vite demo styles):

```css
* { box-sizing: border-box; margin: 0; }
:root {
  --bg: #f4f5f7; --surface: #fff; --border: #dfe1e6;
  --text: #172b4d; --muted: #6b778c; --accent: #0052cc;
  --low: #6b778c; --med: #0052cc; --high: #ff8b00; --urgent: #de350b;
}
body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  background: var(--bg); color: var(--text); }
button { cursor: pointer; font: inherit; }
input, textarea, select { font: inherit; }
```

Delete `web/src/App.css` and the Vite logo assets.

- [ ] **Step 4: Verify build**

Run: `npm run build --workspace=web`
Expected: builds with no type errors.

- [ ] **Step 5: Commit**

```bash
git add web/src
git commit -m "feat: typed API client, routing shell, base styles"
```

---

### Task 8: Board page with drag & drop

**Files:**
- Create: `web/src/components/TopNav.tsx`, `web/src/components/HomeRedirect.tsx`, `web/src/components/BoardPage.tsx`, `web/src/components/ColumnLane.tsx`, `web/src/components/CardItem.tsx`
- Create: `web/src/board.css` (imported by BoardPage)

- [ ] **Step 1: TopNav + HomeRedirect**

`web/src/components/TopNav.tsx`:

```tsx
import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api } from '../api'
import type { Board } from '../types'

export default function TopNav() {
  const [boards, setBoards] = useState<Board[]>([])
  const { boardId } = useParams()
  const navigate = useNavigate()

  useEffect(() => { api.boards.list().then(setBoards) }, [boardId])

  async function newBoard() {
    const name = window.prompt('Board name?')
    if (!name) return
    const b = await api.boards.create(name)
    navigate(`/board/${b.id}`)
  }

  return (
    <nav className="topnav">
      <span className="brand">Agent Workbench</span>
      <select
        value={boardId ?? ''}
        onChange={(e) => e.target.value && navigate(`/board/${e.target.value}`)}
      >
        <option value="" disabled>Select board…</option>
        {boards.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
      </select>
      <button onClick={newBoard}>+ New board</button>
      <span className="spacer" />
      {boardId && <Link to={`/board/${boardId}/template`}>Template</Link>}
      <Link to="/workers">Workers</Link>
    </nav>
  )
}
```

`web/src/components/HomeRedirect.tsx`:

```tsx
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../api'

export default function HomeRedirect() {
  const navigate = useNavigate()
  const [empty, setEmpty] = useState(false)
  useEffect(() => {
    api.boards.list().then((boards) => {
      if (boards.length > 0) navigate(`/board/${boards[0].id}`, { replace: true })
      else setEmpty(true)
    })
  }, [navigate])
  return empty ? <p className="empty-state">No boards yet — create one from the top bar.</p> : null
}
```

- [ ] **Step 2: BoardPage with dnd-kit**

`web/src/components/BoardPage.tsx`:

```tsx
import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import {
  DndContext, DragOverlay, PointerSensor, useSensor, useSensors,
  type DragEndEvent, type DragStartEvent,
} from '@dnd-kit/core'
import { api } from '../api'
import type { BoardDetail, Card, Worker } from '../types'
import ColumnLane from './ColumnLane'
import CardItem from './CardItem'
import CardDetailPanel from './CardDetailPanel'
import '../board.css'

export default function BoardPage() {
  const { boardId } = useParams()
  const id = Number(boardId)
  const [board, setBoard] = useState<BoardDetail | null>(null)
  const [cards, setCards] = useState<Card[]>([])
  const [workers, setWorkers] = useState<Worker[]>([])
  const [activeCard, setActiveCard] = useState<Card | null>(null)
  const [openCardId, setOpenCardId] = useState<number | null>(null)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }))

  const reload = useCallback(() => {
    api.boards.get(id).then(setBoard)
    api.cards.list(id).then(setCards)
    api.workers.list().then(setWorkers)
  }, [id])

  useEffect(reload, [reload])

  function onDragStart(e: DragStartEvent) {
    setActiveCard(cards.find((c) => c.id === e.active.id) ?? null)
  }

  async function onDragEnd(e: DragEndEvent) {
    setActiveCard(null)
    const { active, over } = e
    if (!over) return
    const card = cards.find((c) => c.id === active.id)
    if (!card) return

    let targetColumnId: number
    let targetPosition: number
    if (String(over.id).startsWith('col-')) {
      targetColumnId = Number(String(over.id).slice(4))
      targetPosition = cards.filter((c) => c.column_id === targetColumnId && c.id !== card.id).length
    } else {
      const overCard = cards.find((c) => c.id === over.id)
      if (!overCard || overCard.id === card.id) return
      targetColumnId = overCard.column_id
      targetPosition = overCard.position
    }

    const prev = cards
    setCards((cs) => {
      const without = cs.filter((c) => c.id !== card.id)
      const moved = { ...card, column_id: targetColumnId, position: targetPosition - 0.5 }
      return [...without, moved].sort((a, b) =>
        a.column_id - b.column_id || a.position - b.position)
    })
    try {
      await api.cards.move(card.id, targetColumnId, targetPosition)
      setCards(await api.cards.list(id))
    } catch {
      setCards(prev)
    }
  }

  async function addCard(columnId: number) {
    const title = window.prompt('Card title?')
    if (!title) return
    await api.cards.create(id, { title, columnId })
    setCards(await api.cards.list(id))
  }

  if (!board) return null

  return (
    <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd}>
      <div className="board">
        {board.columns.map((col) => (
          <ColumnLane
            key={col.id}
            column={col}
            cards={cards.filter((c) => c.column_id === col.id)}
            workers={workers}
            onAddCard={() => addCard(col.id)}
            onOpenCard={setOpenCardId}
            onColumnsChanged={reload}
          />
        ))}
      </div>
      <DragOverlay>
        {activeCard && <CardItem card={activeCard} workers={workers} overlay />}
      </DragOverlay>
      {openCardId !== null && (
        <CardDetailPanel
          cardId={openCardId}
          board={board}
          workers={workers}
          onClose={() => { setOpenCardId(null); reload() }}
        />
      )}
    </DndContext>
  )
}
```

- [ ] **Step 3: ColumnLane and CardItem**

`web/src/components/ColumnLane.tsx`:

```tsx
import { useDroppable } from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { api } from '../api'
import type { Card, Column, Worker } from '../types'
import CardItem from './CardItem'

interface Props {
  column: Column
  cards: Card[]
  workers: Worker[]
  onAddCard: () => void
  onOpenCard: (id: number) => void
  onColumnsChanged: () => void
}

export default function ColumnLane({ column, cards, workers, onAddCard, onOpenCard, onColumnsChanged }: Props) {
  const { setNodeRef } = useDroppable({ id: `col-${column.id}` })

  async function rename() {
    const name = window.prompt('Column name?', column.name)
    if (!name || name === column.name) return
    await api.columns.update(column.id, { name })
    onColumnsChanged()
  }

  async function remove() {
    if (!window.confirm(`Delete column "${column.name}"?`)) return
    try {
      await api.columns.remove(column.id)
      onColumnsChanged()
    } catch (e) {
      window.alert((e as Error).message)
    }
  }

  return (
    <div className="column" ref={setNodeRef}>
      <header>
        <h2 onDoubleClick={rename}>{column.name}</h2>
        <span className="count">{cards.length}</span>
        <button className="ghost" onClick={remove} title="Delete column">×</button>
      </header>
      <SortableContext items={cards.map((c) => c.id)} strategy={verticalListSortingStrategy}>
        <div className="cards">
          {cards.map((card) => (
            <CardItem key={card.id} card={card} workers={workers} onOpen={() => onOpenCard(card.id)} />
          ))}
        </div>
      </SortableContext>
      <button className="add-card" onClick={onAddCard}>+ Add card</button>
    </div>
  )
}
```

`web/src/components/CardItem.tsx`:

```tsx
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import type { Card, Worker } from '../types'

interface Props {
  card: Card
  workers: Worker[]
  onOpen?: () => void
  overlay?: boolean
}

export default function CardItem({ card, workers, onOpen, overlay }: Props) {
  const sortable = useSortable({ id: card.id, disabled: overlay })
  const worker = workers.find((w) => w.id === card.worker_id)
  const promptDot = card.prompt_frozen === null ? 'live' : 'frozen'

  const style = overlay ? undefined : {
    transform: CSS.Transform.toString(sortable.transform),
    transition: sortable.transition,
    opacity: sortable.isDragging ? 0.4 : 1,
  }

  return (
    <div
      className={`card priority-${card.priority}`}
      ref={overlay ? undefined : sortable.setNodeRef}
      style={style}
      {...(overlay ? {} : { ...sortable.attributes, ...sortable.listeners })}
      onClick={onOpen}
    >
      <div className="card-title">{card.title}</div>
      <div className="card-meta">
        {card.repo && <span className="repo">{card.repo}</span>}
        <span className={`badge ${card.priority}`}>{card.priority}</span>
        {worker && <span className="chip">{worker.name}</span>}
        <span className={`dot ${promptDot}`} title={`prompt: ${promptDot}`} />
      </div>
    </div>
  )
}
```

(`@dnd-kit/utilities` ships with `@dnd-kit/sortable`; add explicitly if the import fails: `npm install --workspace=web @dnd-kit/utilities`.)

- [ ] **Step 4: Board styles**

`web/src/board.css`:

```css
.topnav { display: flex; align-items: center; gap: 12px; padding: 10px 16px;
  background: var(--surface); border-bottom: 1px solid var(--border); }
.topnav .brand { font-weight: 700; }
.topnav .spacer { flex: 1; }
.board { display: flex; gap: 12px; padding: 16px; overflow-x: auto;
  align-items: flex-start; height: calc(100vh - 53px); }
.column { background: #ebecf0; border-radius: 8px; width: 280px; flex-shrink: 0;
  display: flex; flex-direction: column; max-height: 100%; }
.column header { display: flex; align-items: center; gap: 8px; padding: 10px 12px; }
.column h2 { font-size: 14px; flex: 1; }
.column .count { color: var(--muted); font-size: 12px; }
.cards { padding: 0 8px; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; }
.card { background: var(--surface); border-radius: 6px; padding: 10px;
  box-shadow: 0 1px 1px rgba(9,30,66,.25); cursor: pointer; }
.card-title { font-size: 14px; margin-bottom: 6px; }
.card-meta { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 11px; }
.repo { color: var(--muted); }
.badge { padding: 1px 6px; border-radius: 10px; color: #fff; text-transform: uppercase; font-size: 10px; }
.badge.low { background: var(--low); } .badge.med { background: var(--med); }
.badge.high { background: var(--high); } .badge.urgent { background: var(--urgent); }
.chip { background: #e4e6ea; border-radius: 10px; padding: 1px 8px; }
.dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
.dot.live { background: #36b37e; } .dot.frozen { background: #6554c0; }
.add-card { margin: 8px; padding: 6px; background: none; border: none;
  color: var(--muted); text-align: left; border-radius: 4px; }
.add-card:hover { background: rgba(9,30,66,.08); }
.ghost { background: none; border: none; color: var(--muted); }
.empty-state { padding: 40px; text-align: center; color: var(--muted); }
```

Stub `web/src/components/CardDetailPanel.tsx` for now (implemented in Task 9):

```tsx
import type { BoardDetail, Worker } from '../types'
interface Props { cardId: number; board: BoardDetail; workers: Worker[]; onClose: () => void }
export default function CardDetailPanel(_props: Props) { return null }
```

- [ ] **Step 5: Verify build + manual smoke test**

Run: `npm run build --workspace=web` → no type errors.
Run `npm run dev` at root, open http://localhost:5173: create board, add cards, drag between columns, refresh to confirm persistence.

- [ ] **Step 6: Commit**

```bash
git add web/src
git commit -m "feat: board page with drag-and-drop columns and cards"
```

---

### Task 9: Card detail panel with prompt workflow

**Files:**
- Modify: `web/src/components/CardDetailPanel.tsx` (replace stub)
- Create: `web/src/detail.css`

- [ ] **Step 1: Implement CardDetailPanel**

`web/src/components/CardDetailPanel.tsx`:

```tsx
import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import type { BoardDetail, CardDetail, PromptResponse, Worker } from '../types'
import '../detail.css'

interface Props {
  cardId: number
  board: BoardDetail
  workers: Worker[]
  onClose: () => void
}

const TEXT_FIELDS = [
  ['goal', 'Goal'], ['context', 'Context'], ['acceptance_criteria', 'Acceptance Criteria'],
  ['constraints', 'Constraints'], ['expected_output', 'Expected Output'], ['do_not_do', 'Do NOT'],
] as const

export default function CardDetailPanel({ cardId, board, workers, onClose }: Props) {
  const [card, setCard] = useState<CardDetail | null>(null)
  const [prompt, setPrompt] = useState<PromptResponse | null>(null)
  const [showPrompt, setShowPrompt] = useState(false)
  const [copied, setCopied] = useState(false)

  const reload = useCallback(async () => {
    setCard(await api.cards.get(cardId))
    setPrompt(await api.prompt.get(cardId))
  }, [cardId])

  useEffect(() => { reload() }, [reload])

  async function save(field: string, value: string | number | null) {
    await api.cards.update(cardId, { [field]: value } as any)
    await reload()
  }

  async function freeze(force = false) {
    try {
      await api.prompt.freeze(cardId, force)
    } catch {
      if (window.confirm('Prompt already frozen. Overwrite with a fresh render?')) {
        await api.prompt.freeze(cardId, true)
      }
    }
    await reload()
  }

  async function copyPrompt() {
    if (!prompt) return
    await navigator.clipboard.writeText(prompt.rendered)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  async function addLink() {
    const label = window.prompt('Link label?')
    if (!label) return
    const url = window.prompt('URL?')
    if (!url) return
    await api.links.create(cardId, { label, url })
    await reload()
  }

  async function deleteCard() {
    if (!window.confirm('Delete this card?')) return
    await api.cards.remove(cardId)
    onClose()
  }

  if (!card) return null

  return (
    <div className="panel-backdrop" onClick={onClose}>
      <aside className="panel" onClick={(e) => e.stopPropagation()}>
        <header>
          <input
            className="title-input"
            defaultValue={card.title}
            onBlur={(e) => e.target.value !== card.title && save('title', e.target.value)}
          />
          <button className="ghost" onClick={onClose}>✕</button>
        </header>

        <div className="field-row">
          <label>Column
            <select
              value={card.column_id}
              onChange={(e) => api.cards.move(cardId, Number(e.target.value), 0).then(reload)}
            >
              {board.columns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label>Priority
            <select value={card.priority} onChange={(e) => save('priority', e.target.value)}>
              {['low', 'med', 'high', 'urgent'].map((p) => <option key={p}>{p}</option>)}
            </select>
          </label>
          <label>Worker
            <select
              value={card.worker_id ?? ''}
              onChange={(e) => save('worker_id', e.target.value ? Number(e.target.value) : null)}
            >
              <option value="">—</option>
              {workers.filter((w) => w.active === 1).map((w) => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
          </label>
        </div>

        <div className="field-row">
          <label>Repo
            <input defaultValue={card.repo}
              onBlur={(e) => e.target.value !== card.repo && save('repo', e.target.value)} />
          </label>
          <label>Branch
            <input defaultValue={card.branch}
              onBlur={(e) => e.target.value !== card.branch && save('branch', e.target.value)} />
          </label>
        </div>

        <label className="field">PR URL
          <input defaultValue={card.pr_url}
            onBlur={(e) => e.target.value !== card.pr_url && save('pr_url', e.target.value)} />
        </label>

        {TEXT_FIELDS.map(([field, label]) => (
          <label className="field" key={field}>{label}
            <textarea
              defaultValue={card[field]}
              rows={3}
              onBlur={(e) => e.target.value !== card[field] && save(field, e.target.value)}
            />
          </label>
        ))}

        <section className="links">
          <h3>Links <button className="ghost" onClick={addLink}>+ add</button></h3>
          <ul>
            {card.links.map((l) => (
              <li key={l.id}>
                <a href={l.url} target="_blank" rel="noreferrer">{l.label}</a>
                {l.type && <span className="chip">{l.type}</span>}
                <button className="ghost" onClick={() => api.links.remove(l.id).then(reload)}>×</button>
              </li>
            ))}
          </ul>
        </section>

        <section className="prompt">
          <h3>
            Prompt
            {prompt && <span className={`badge prompt-${prompt.status}`}>{prompt.status}</span>}
          </h3>
          <div className="prompt-actions">
            <button onClick={() => setShowPrompt(!showPrompt)}>
              {showPrompt ? 'Hide' : 'Generate Preview'}
            </button>
            {prompt?.status === 'live' && <button onClick={() => freeze()}>Freeze</button>}
            {prompt && prompt.status !== 'live' && (
              <>
                <button onClick={() => freeze(true)}>Regenerate</button>
                <button onClick={() => api.prompt.unfreeze(cardId).then(reload)}>Unfreeze</button>
              </>
            )}
            <button onClick={copyPrompt}>{copied ? 'Copied!' : 'Copy'}</button>
          </div>
          {showPrompt && prompt && (
            prompt.status === 'live' ? (
              <pre className="prompt-preview">{prompt.rendered}</pre>
            ) : (
              <textarea
                className="prompt-editor"
                defaultValue={prompt.rendered}
                rows={16}
                onBlur={(e) =>
                  e.target.value !== prompt.rendered &&
                  api.prompt.update(cardId, e.target.value).then(reload)
                }
              />
            )
          )}
          {prompt?.status === 'stale' && (
            <p className="stale-note">Card or template changed since freeze. Regenerate to refresh, or keep the frozen text.</p>
          )}
        </section>

        <footer>
          <span className="muted">Updated {card.updated_at}</span>
          <button className="danger" onClick={deleteCard}>Delete card</button>
        </footer>
      </aside>
    </div>
  )
}
```

- [ ] **Step 2: Panel styles**

`web/src/detail.css`:

```css
.panel-backdrop { position: fixed; inset: 0; background: rgba(9,30,66,.4); z-index: 10; }
.panel { position: fixed; top: 0; right: 0; bottom: 0; width: 520px; max-width: 95vw;
  background: var(--surface); padding: 16px; overflow-y: auto;
  display: flex; flex-direction: column; gap: 12px; box-shadow: -2px 0 8px rgba(9,30,66,.2); }
.panel header { display: flex; gap: 8px; align-items: center; }
.title-input { flex: 1; font-size: 18px; font-weight: 600; border: none; padding: 4px; }
.title-input:focus { outline: 1px solid var(--accent); border-radius: 4px; }
.field-row { display: flex; gap: 10px; }
.field-row label, .field { display: flex; flex-direction: column; gap: 4px;
  font-size: 12px; color: var(--muted); flex: 1; }
.panel input, .panel select, .panel textarea { border: 1px solid var(--border);
  border-radius: 4px; padding: 6px; color: var(--text); }
.panel textarea { resize: vertical; }
.links ul { list-style: none; display: flex; flex-direction: column; gap: 4px; }
.links li { display: flex; gap: 8px; align-items: center; font-size: 13px; }
.prompt h3, .links h3 { font-size: 13px; display: flex; gap: 8px; align-items: center; }
.prompt-actions { display: flex; gap: 8px; margin: 8px 0; flex-wrap: wrap; }
.prompt-actions button { border: 1px solid var(--border); background: var(--surface);
  border-radius: 4px; padding: 4px 10px; }
.prompt-preview { background: #f4f5f7; border-radius: 4px; padding: 10px;
  font-size: 12px; white-space: pre-wrap; max-height: 320px; overflow-y: auto; }
.prompt-editor { width: 100%; font-family: ui-monospace, monospace; font-size: 12px; }
.badge.prompt-live { background: #36b37e; }
.badge.prompt-frozen { background: #6554c0; }
.badge.prompt-stale { background: #ff8b00; }
.stale-note { font-size: 12px; color: var(--high); }
.panel footer { margin-top: auto; display: flex; justify-content: space-between;
  align-items: center; font-size: 12px; }
.muted { color: var(--muted); }
.danger { color: var(--urgent); background: none; border: 1px solid var(--urgent);
  border-radius: 4px; padding: 4px 10px; }
```

- [ ] **Step 3: Verify build + manual test**

Run: `npm run build --workspace=web` → no errors.
Manual: open card → edit fields → Generate Preview → Freeze → edit frozen text → change a card field → badge turns stale → Regenerate → Copy.

- [ ] **Step 4: Commit**

```bash
git add web/src
git commit -m "feat: card detail panel with prompt freeze workflow"
```

---

### Task 10: Workers page + template editor + column add

**Files:**
- Modify: `web/src/components/WorkersPage.tsx`, `web/src/components/TemplatePage.tsx` (replace stubs)
- Modify: `web/src/components/BoardPage.tsx` (add "+ Add column" button)
- Create: `web/src/settings.css`

- [ ] **Step 1: WorkersPage**

`web/src/components/WorkersPage.tsx`:

```tsx
import { useEffect, useState } from 'react'
import { api } from '../api'
import type { Worker } from '../types'
import '../settings.css'

const FIELDS = [
  ['name', 'Name'], ['agent_type', 'Agent type'], ['model', 'Model'],
  ['environment', 'Environment'], ['default_working_dir', 'Working dir'], ['notes', 'Notes'],
] as const

export default function WorkersPage() {
  const [workers, setWorkers] = useState<Worker[]>([])
  const reload = () => api.workers.list().then(setWorkers)
  useEffect(() => { reload() }, [])

  async function add() {
    const name = window.prompt('Worker name?')
    if (!name) return
    await api.workers.create({ name })
    reload()
  }

  return (
    <div className="settings-page">
      <h1>Workers <button onClick={add}>+ Add worker</button></h1>
      <table>
        <thead>
          <tr>{FIELDS.map(([, l]) => <th key={l}>{l}</th>)}<th>Active</th><th /></tr>
        </thead>
        <tbody>
          {workers.map((w) => (
            <tr key={w.id} className={w.active ? '' : 'inactive'}>
              {FIELDS.map(([f]) => (
                <td key={f}>
                  <input
                    defaultValue={w[f]}
                    onBlur={(e) => e.target.value !== w[f] &&
                      api.workers.update(w.id, { [f]: e.target.value }).then(reload)}
                  />
                </td>
              ))}
              <td>
                <input type="checkbox" checked={w.active === 1}
                  onChange={(e) => api.workers.update(w.id, { active: e.target.checked }).then(reload)} />
              </td>
              <td>
                <button className="ghost" onClick={() =>
                  window.confirm(`Delete ${w.name}?`) && api.workers.remove(w.id).then(reload)}>×</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
```

- [ ] **Step 2: TemplatePage**

`web/src/components/TemplatePage.tsx`:

```tsx
import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { api } from '../api'
import '../settings.css'

const PLACEHOLDERS = [
  'title', 'repo', 'branch', 'goal', 'context', 'acceptance_criteria',
  'constraints', 'worker_profile', 'expected_output', 'do_not_do', 'priority', 'pr_url',
]

export default function TemplatePage() {
  const { boardId } = useParams()
  const id = Number(boardId)
  const [template, setTemplate] = useState('')
  const [saved, setSaved] = useState(false)

  useEffect(() => { api.boards.get(id).then((b) => setTemplate(b.prompt_template)) }, [id])

  async function save() {
    await api.boards.update(id, { prompt_template: template })
    setSaved(true)
    setTimeout(() => setSaved(false), 1500)
  }

  return (
    <div className="settings-page">
      <h1>Prompt template <button onClick={save}>{saved ? 'Saved!' : 'Save'}</button></h1>
      <p className="muted">
        Placeholders: {PLACEHOLDERS.map((p) => <code key={p}>{'{{' + p + '}}'}</code>)}
      </p>
      <textarea
        className="template-editor"
        value={template}
        onChange={(e) => setTemplate(e.target.value)}
        rows={28}
      />
    </div>
  )
}
```

- [ ] **Step 3: settings.css + add-column button**

`web/src/settings.css`:

```css
.settings-page { padding: 24px; max-width: 1100px; }
.settings-page h1 { font-size: 20px; margin-bottom: 16px; display: flex; gap: 12px; align-items: center; }
.settings-page h1 button { font-size: 13px; border: 1px solid var(--border);
  background: var(--surface); border-radius: 4px; padding: 4px 10px; }
.settings-page table { width: 100%; border-collapse: collapse; background: var(--surface);
  border: 1px solid var(--border); border-radius: 6px; }
.settings-page th, .settings-page td { padding: 6px 8px; text-align: left;
  border-bottom: 1px solid var(--border); font-size: 13px; }
.settings-page td input[type="text"], .settings-page td input:not([type]) {
  width: 100%; border: 1px solid transparent; border-radius: 4px; padding: 4px; }
.settings-page td input:not([type="checkbox"]):focus { border-color: var(--accent); outline: none; }
tr.inactive { opacity: 0.5; }
.template-editor { width: 100%; font-family: ui-monospace, monospace; font-size: 13px;
  border: 1px solid var(--border); border-radius: 6px; padding: 12px; }
.settings-page code { background: #ebecf0; border-radius: 3px; padding: 1px 5px;
  margin-right: 4px; font-size: 12px; }
```

In `BoardPage.tsx`, after the columns `.map(...)` inside `<div className="board">`, add:

```tsx
<button
  className="add-column"
  onClick={async () => {
    const name = window.prompt('Column name?')
    if (!name) return
    await api.columns.create(id, name)
    reload()
  }}
>
  + Add column
</button>
```

And in `board.css` add:

```css
.add-column { flex-shrink: 0; width: 200px; border: 2px dashed var(--border);
  background: none; border-radius: 8px; padding: 12px; color: var(--muted); height: 48px; }
```

- [ ] **Step 4: Verify build + manual test**

Run: `npm run build --workspace=web` → no errors.
Manual: add/edit/deactivate worker; assign worker to card and confirm prompt includes profile; edit template, confirm frozen prompts go stale; add + rename (double-click) + delete columns.

- [ ] **Step 5: Commit**

```bash
git add web/src
git commit -m "feat: workers roster, template editor, add-column"
```

---

### Task 11: README + final verification

**Files:**
- Create: `README.md`

- [ ] **Step 1: README**

```markdown
# Agent Workbench

Local-first Trello-like board for managing AI coding agent tasks. Create cards,
assign workers (agent profiles), generate copy-ready prompts, track work through
customizable columns.

## Run

    npm install
    npm run dev

- Web UI: http://localhost:5173
- API: http://127.0.0.1:3001 (local only)
- DB: ./data/agent-ops.db (override with AGENT_OPS_DB env var)

## Test

    npm test

## Stack

React + Vite + dnd-kit · Hono · better-sqlite3 · Vitest

Design spec: docs/superpowers/specs/2026-06-10-agent-workbench-design.md
```

- [ ] **Step 2: Full verification**

Run: `npm test --workspace=server` → all pass.
Run: `npm run build --workspace=web` → no errors.
Run: `npm run dev` → end-to-end manual pass of the core workflow: create board → add card → fill fields → assign worker → freeze prompt → copy → move card to Done → add PR link.

- [ ] **Step 3: Commit**

```bash
git add README.md
git commit -m "docs: README with run/test instructions"
```

