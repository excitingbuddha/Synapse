# Worker Self-Registration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let an OpenCode agent register itself with Synapse by friendly name on startup via create-or-get, returning the worker id, idempotently and with no duplicates.

**Architecture:** A single shared `registerWorker` helper performs a normalized create-or-get inside a synchronous better-sqlite3 transaction. It is exposed through a REST endpoint (`POST /api/workers/register`) and an MCP tool (`register_worker`), both returning `{ worker, created }`. No schema change, no migration.

**Tech Stack:** TypeScript, Hono, better-sqlite3, Zod, vitest, MCP SDK.

---

## File Structure

- `server/src/routes/workers.ts` — add exported `registerWorker(db, input)` helper + `POST /workers/register` route. Helper is the single source of create-or-get logic.
- `server/src/mcp/tools.ts` — add `register_worker` MCP tool that calls `registerWorker`.
- `server/test/workers.test.ts` — REST + helper behavior tests.
- `server/test/mcp.test.ts` — MCP tool create/reuse tests.
- `README.md` — document the tool and a startup example.

The `registerWorker` helper holds all create-or-get logic so the REST route and MCP tool stay thin and identical in behavior.

---

## Task 1: `registerWorker` helper + REST endpoint

**Files:**
- Modify: `server/src/routes/workers.ts`
- Test: `server/test/workers.test.ts`

- [ ] **Step 1: Write the failing tests**

Add inside the existing `describe('workers', ...)` block in `server/test/workers.test.ts`:

```ts
it('register creates a new worker', async () => {
  const res = await post('/api/workers/register', { name: 'Match Listing Agent' })
  expect(res.status).toBe(200)
  const body = await json(res)
  expect(body.created).toBe(true)
  expect(body.worker.id).toBeGreaterThan(0)
  expect(body.worker.name).toBe('Match Listing Agent')
})

it('register reuses an existing worker by name', async () => {
  const first = await json(await post('/api/workers/register', { name: 'Feed Pipeline Agent' }))
  const second = await json(await post('/api/workers/register', { name: 'Feed Pipeline Agent' }))
  expect(first.created).toBe(true)
  expect(second.created).toBe(false)
  expect(second.worker.id).toBe(first.worker.id)
})

it('register is idempotent under repeated calls (one row)', async () => {
  for (let i = 0; i < 5; i++) {
    await post('/api/workers/register', { name: 'OpenCode Agent Alpha' })
  }
  const row = db.prepare("SELECT COUNT(*) AS n FROM workers WHERE name = ?").get('OpenCode Agent Alpha') as { n: number }
  expect(row.n).toBe(1)
})

it('register trims the name so " Agent " and "Agent" are the same worker', async () => {
  const spaced = await json(await post('/api/workers/register', { name: ' Agent ' }))
  const tight = await json(await post('/api/workers/register', { name: 'Agent' }))
  expect(tight.created).toBe(false)
  expect(tight.worker.id).toBe(spaced.worker.id)
  expect(spaced.worker.name).toBe('Agent')
})

it('register rejects a blank name', async () => {
  const res = await post('/api/workers/register', { name: '   ' })
  expect(res.status).toBe(400)
})

it('register reuses the lowest id when duplicate names already exist', async () => {
  const a = db.prepare("INSERT INTO workers(name) VALUES('Dup')").run()
  const b = db.prepare("INSERT INTO workers(name) VALUES('Dup')").run()
  expect(Number(b.lastInsertRowid)).toBeGreaterThan(Number(a.lastInsertRowid))
  const body = await json(await post('/api/workers/register', { name: 'Dup' }))
  expect(body.created).toBe(false)
  expect(body.worker.id).toBe(Number(a.lastInsertRowid))
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd server && npx vitest run test/workers.test.ts`
Expected: FAIL — `POST /api/workers/register` returns 404 (route not defined), assertions on `created` fail.

- [ ] **Step 3: Implement the helper and route**

In `server/src/routes/workers.ts`, add a `registerSchema` near `createSchema` and export the `registerWorker` helper above `workersRoutes()`:

```ts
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
```

Add the import for `DB` at the top of the file (alongside the existing imports):

```ts
import type { DB } from '../db'
```

Inside `workersRoutes()`, add the route (after `POST /workers`):

```ts
r.post('/workers/register', async (c) => {
  const parsed = registerSchema.safeParse(await c.req.json().catch(() => ({})))
  if (!parsed.success) return c.json({ error: 'invalid body' }, 400)
  if (!parsed.data.name.trim()) return c.json({ error: 'name is required' }, 400)
  const db = c.get('db')
  const result = registerWorker(db, parsed.data)
  if (result.created) publish('WorkerUpdated', { worker: result.worker })
  return c.json(result, 200)
})
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd server && npx vitest run test/workers.test.ts`
Expected: PASS (all `workers` tests including the new ones).

- [ ] **Step 5: Commit**

```bash
git add server/src/routes/workers.ts server/test/workers.test.ts
git commit -m "feat: add registerWorker create-or-get helper and REST endpoint"
```

---

## Task 2: `register_worker` MCP tool

**Files:**
- Modify: `server/src/mcp/tools.ts`
- Test: `server/test/mcp.test.ts`

- [ ] **Step 1: Write the failing tests**

Add to `server/test/mcp.test.ts` inside the top-level `describe` (next to other tool tests):

```ts
it('register_worker creates then reuses a worker by name', async () => {
  const first = await callTool('register_worker', { name: 'GPT Platform Engineer' })
  expect(first.isError).toBe(false)
  expect(first.payload.created).toBe(true)
  expect(first.payload.worker.id).toBeGreaterThan(0)

  const second = await callTool('register_worker', { name: 'GPT Platform Engineer' })
  expect(second.payload.created).toBe(false)
  expect(second.payload.worker.id).toBe(first.payload.worker.id)
})

it('register_worker errors on a blank name', async () => {
  const res = await callTool('register_worker', { name: '   ' })
  expect(res.isError).toBe(true)
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd server && npx vitest run test/mcp.test.ts`
Expected: FAIL — tool `register_worker` not found / call returns an error payload about unknown tool.

- [ ] **Step 3: Register the tool**

In `server/src/mcp/tools.ts`, add the import at the top alongside existing imports:

```ts
import { registerWorker } from '../routes/workers'
```

Inside `registerTools(server, db)`, before its final closing brace, add:

```ts
server.registerTool(
  'register_worker',
  {
    description:
      'Register an agent worker by friendly name (create-or-get). Returns the worker and whether it was created. Safe to call repeatedly on startup; reuses an existing worker with the same name.',
    inputSchema: {
      name: z.string().describe('Friendly worker name, e.g. "Match Listing Agent".'),
      agent_type: z.string().optional(),
      model: z.string().optional(),
      environment: z.string().optional(),
      default_working_dir: z.string().optional(),
      notes: z.string().optional(),
    },
  },
  async (args) => {
    try {
      const result = registerWorker(db, args as any)
      if (result.created) publish('WorkerUpdated', { worker: result.worker })
      return ok(result)
    } catch (e) {
      return err(e instanceof Error ? e.message : 'failed to register worker')
    }
  }
)
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd server && npx vitest run test/mcp.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/mcp/tools.ts server/test/mcp.test.ts
git commit -m "feat: add register_worker MCP tool"
```

---

## Task 3: Documentation

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Add the tool to the Write tools list**

In `README.md`, in the Write tool bullet list (~line 169-170), add `register_worker` to the list of write tools.

- [ ] **Step 2: Add a startup / self-registration example**

In the "Agent workflow examples" section (~line 194-213), add a subsection before "Start work":

````markdown
**Startup / self-registration**

On startup an agent registers itself by friendly name and gets back a worker id.
The call is create-or-get and safe to repeat on every start:

```
synapse_register_worker name="OpenCode Agent Alpha"
# -> { "worker": { "id": 7, "name": "OpenCode Agent Alpha", ... }, "created": true }
# calling again returns the same worker with "created": false
```
````

- [ ] **Step 3: Commit**

```bash
git add README.md
git commit -m "docs: document register_worker self-registration"
```

---

## Self-Review Notes

- **Spec coverage:** create-or-get (Task 1 helper), reuse (Task 1/2 tests), idempotent/no-dup (Task 1 count test), trim normalization (Task 1 trim test), blank rejection (Task 1/2), lowest-id reuse for existing duplicates (Task 1 test), `{worker, created}` return (all tasks), MCP + REST surfaces (Task 1 + 2), docs (Task 3). All covered.
- **Non-mutation:** helper returns existing row without UPDATE — satisfies "reused workers non-mutating".
- **Backward compat:** existing routes/schemas untouched; no migration; `workers.name` stays non-unique.
- **Type consistency:** `registerWorker` name used identically in Task 1 (definition) and Task 2 (import/call). Return shape `{ worker, created }` consistent across REST, MCP, and tests.
