# Plan/Build Cards Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add Plan and Build card types so a Plan card can spawn child Build tasks (with inherited context), track their completion rollup, and live in a separate Plan view, without changing the columns table or board model.

**Architecture:** Three new nullable/defaulted columns on the existing `cards` table via the guarded-ALTER migration pattern. Server gains a `POST /api/cards/:id/convert` endpoint plus `children`/`parent` enrichment on `GET /api/cards/:id`, and `card_type`/`plan_status`/`parent_card_id` flow through create/update. Web gets a Plan|Build toggle on BoardPage, a Plan view with four `plan_status` lanes, a TaskGenDialog for spawning children, and rollup/parent UI in CardDetailPanel.

**Tech Stack:** Hono + better-sqlite3 + zod (server), React + TypeScript + Vite + @dnd-kit (web), vitest (tests).

---

## File Structure

- **Modify** `server/src/db.ts` — add three guarded `ALTER TABLE cards` migrations.
- **Modify** `server/src/routes/cards.ts` — accept new fields in create/update, enrich GET, add convert route + rollup helper.
- **Create** `server/test/convert.test.ts` — convert + enrichment + validation tests.
- **Modify** `web/src/types.ts` — extend `Card`, add `CardChild`/`PlanParent`, extend `CardDetail`, add `PlanStatus`/`CardType`.
- **Modify** `web/src/api.ts` — add `api.cards.convert`.
- **Create** `web/src/components/TaskGenDialog.tsx` — heuristic task suggestion + editable list dialog.
- **Modify** `web/src/components/BoardPage.tsx` — Plan|Build toggle, Build filter, Plan view lanes, New plan action.
- **Modify** `web/src/components/CardDetailPanel.tsx` — plan_status selector, Generate Tasks, children checklist, parent breadcrumb.
- **Modify** `web/src/board.css` — Plan view lanes, rollup bar, ready-to-close badge styling.

---

## Task 1: Schema migration for card_type, plan_status, parent_card_id

**Files:**
- Modify: `server/src/db.ts:100-104`
- Test: `server/test/db.test.ts`

- [ ] **Step 1: Write the failing test**

Add to `server/test/db.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { createDb } from '../src/db'

describe('plan/build migration', () => {
  it('adds card_type, plan_status, parent_card_id columns', () => {
    const db = createDb(':memory:')
    const cols = db.prepare('PRAGMA table_info(cards)').all() as { name: string }[]
    const names = cols.map((c) => c.name)
    expect(names).toContain('card_type')
    expect(names).toContain('plan_status')
    expect(names).toContain('parent_card_id')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test --workspace=server -- db.test.ts`
Expected: FAIL — `card_type` not in column names.

- [ ] **Step 3: Add the migrations**

In `server/src/db.ts`, immediately after the `original_prompt` guarded block (db.ts:103) and before `return db` (db.ts:104):

```ts
  if (!cardCols.some((c) => c.name === 'card_type')) {
    db.exec("ALTER TABLE cards ADD COLUMN card_type TEXT NOT NULL DEFAULT 'build' CHECK(card_type IN ('plan','build'))")
  }
  if (!cardCols.some((c) => c.name === 'plan_status')) {
    db.exec("ALTER TABLE cards ADD COLUMN plan_status TEXT DEFAULT NULL CHECK(plan_status IS NULL OR plan_status IN ('planning','review','approved','archived'))")
  }
  if (!cardCols.some((c) => c.name === 'parent_card_id')) {
    db.exec('ALTER TABLE cards ADD COLUMN parent_card_id INTEGER REFERENCES cards(id) ON DELETE SET NULL')
  }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test --workspace=server -- db.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/db.ts server/test/db.test.ts
git commit -m "feat(server): add card_type, plan_status, parent_card_id columns"
```

---

## Task 2: Accept new fields in create/update; default plan_status

**Files:**
- Modify: `server/src/routes/cards.ts:9-36,82-91,141-159`
- Test: `server/test/convert.test.ts` (create file)

- [ ] **Step 1: Write the failing test**

Create `server/test/convert.test.ts`:

```ts
import { describe, it, expect, beforeEach } from 'vitest'
import { createDb } from '../src/db'
import { createApp } from '../src/app'

const json = (r: Response) => r.json() as any
let app: ReturnType<typeof createApp>
let boardId: number
let firstCol: number

const post = (path: string, body: unknown) =>
  app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const patch = (path: string, body: unknown) =>
  app.request(path, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

beforeEach(async () => {
  const db = createDb(':memory:')
  app = createApp(db)
  const board = await json(await post('/api/boards', { name: 'B' }))
  boardId = board.id
  const detail = await json(await app.request(`/api/boards/${boardId}`))
  firstCol = detail.columns[0].id
})

describe('create plan/build', () => {
  it('creates a plan with default plan_status planning', async () => {
    const card = await json(await post(`/api/boards/${boardId}/cards`, { title: 'Plan A', columnId: firstCol, card_type: 'plan' }))
    expect(card.card_type).toBe('plan')
    expect(card.plan_status).toBe('planning')
  })

  it('defaults to build with null plan_status', async () => {
    const card = await json(await post(`/api/boards/${boardId}/cards`, { title: 'Task', columnId: firstCol }))
    expect(card.card_type).toBe('build')
    expect(card.plan_status).toBeNull()
  })

  it('rejects plan_status on a build card', async () => {
    const card = await json(await post(`/api/boards/${boardId}/cards`, { title: 'T', columnId: firstCol }))
    const res = await patch(`/api/cards/${card.id}`, { plan_status: 'review' })
    expect(res.status).toBe(400)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test --workspace=server -- convert.test.ts`
Expected: FAIL — `card_type` undefined on response.

- [ ] **Step 3: Extend schemas and INSERT**

In `server/src/routes/cards.ts`, add to `createSchema` object (after `pr_url`, before closing, around line 22):

```ts
    card_type: z.enum(['plan', 'build']).optional(),
    plan_status: z.enum(['planning', 'review', 'approved', 'archived']).nullable().optional(),
    parent_card_id: z.number().int().nullable().optional(),
```

Update the POST `/boards/:id/cards` handler (cards.ts:82-91). The existing INSERT is positional. After `const d = body.data`, compute:

```ts
    const cardType = d.card_type ?? 'build'
    const planStatus = cardType === 'plan' ? (d.plan_status ?? 'planning') : null
```

Replace the INSERT with:

```ts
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
```

Add `card_type`, `plan_status`, `parent_card_id` to the `FIELDS` array (cards.ts:32-36) so PATCH can update them:

```ts
  'card_type',
  'plan_status',
  'parent_card_id',
```

In PATCH `/cards/:id` (cards.ts:141-159), after merging body and before the UPDATE, add validation:

```ts
    const merged = { ...card, ...body }
    if (merged.plan_status != null && merged.card_type !== 'plan') {
      return c.json({ error: 'plan_status is only valid on plan cards' }, 400)
    }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test --workspace=server -- convert.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/routes/cards.ts server/test/convert.test.ts
git commit -m "feat(server): accept card_type/plan_status/parent_card_id in create and update"
```

---

## Task 3: Enrich GET /api/cards/:id with children and parent

**Files:**
- Modify: `server/src/routes/cards.ts:131-139`
- Test: `server/test/convert.test.ts`

- [ ] **Step 1: Write the failing test**

Append to `server/test/convert.test.ts`:

```ts
describe('detail enrichment', () => {
  it('returns children with done flag for a plan', async () => {
    const detail = await json(await app.request(`/api/boards/${boardId}`))
    const lastCol = detail.columns[detail.columns.length - 1].id
    const plan = await json(await post(`/api/boards/${boardId}/cards`, { title: 'P', columnId: firstCol, card_type: 'plan' }))
    const child = await json(await post(`/api/boards/${boardId}/cards`, { title: 'C', columnId: firstCol, parent_card_id: plan.id }))
    await app.request(`/api/cards/${child.id}/move`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ columnId: lastCol, position: 0 }) })
    const got = await json(await app.request(`/api/cards/${plan.id}`))
    expect(got.children).toHaveLength(1)
    expect(got.children[0].done).toBe(true)
  })

  it('returns parent for a build child', async () => {
    const plan = await json(await post(`/api/boards/${boardId}/cards`, { title: 'P2', columnId: firstCol, card_type: 'plan' }))
    const child = await json(await post(`/api/boards/${boardId}/cards`, { title: 'C2', columnId: firstCol, parent_card_id: plan.id }))
    const got = await json(await app.request(`/api/cards/${child.id}`))
    expect(got.parent).toEqual({ id: plan.id, title: 'P2' })
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test --workspace=server -- convert.test.ts`
Expected: FAIL — `children`/`parent` undefined.

- [ ] **Step 3: Add a doneColumnId helper and enrich GET**

In `server/src/routes/cards.ts`, add near `renumber` (after line 54):

```ts
function doneColumnId(db: Env['Variables']['db'], boardId: number): number | null {
  const named = db.prepare("SELECT id FROM columns WHERE board_id = ? AND lower(name) = 'done'").get(boardId) as { id: number } | undefined
  if (named) return named.id
  const last = db.prepare('SELECT id FROM columns WHERE board_id = ? ORDER BY position DESC LIMIT 1').get(boardId) as { id: number } | undefined
  return last?.id ?? null
}
```

Replace the GET `/cards/:id` body (cards.ts:131-139) so after loading `card` and `links` it adds enrichment:

```ts
    const doneCol = doneColumnId(db, card.board_id)
    if (card.card_type === 'plan') {
      const children = db
        .prepare(
          `SELECT c.id, c.title, c.column_id, col.name AS column_name
           FROM cards c JOIN columns col ON col.id = c.column_id
           WHERE c.parent_card_id = ? ORDER BY c.position`,
        )
        .all(card.id) as { id: number; title: string; column_id: number; column_name: string }[]
      return c.json({ ...card, links, children: children.map((ch) => ({ ...ch, done: ch.column_id === doneCol })) })
    }
    const parent = card.parent_card_id
      ? (db.prepare('SELECT id, title FROM cards WHERE id = ?').get(card.parent_card_id) as { id: number; title: string } | undefined) ?? null
      : null
    return c.json({ ...card, links, parent })
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test --workspace=server -- convert.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/routes/cards.ts server/test/convert.test.ts
git commit -m "feat(server): enrich card detail with children rollup and parent"
```

---

## Task 4: POST /api/cards/:id/convert

**Files:**
- Modify: `server/src/routes/cards.ts` (add route before `return r`)
- Test: `server/test/convert.test.ts`

- [ ] **Step 1: Write the failing test**

Append to `server/test/convert.test.ts`:

```ts
describe('convert', () => {
  it('creates build children inheriting plan context, in first column', async () => {
    const plan = await json(await post(`/api/boards/${boardId}/cards`, { title: 'P3', columnId: firstCol, card_type: 'plan', repo: 'r', branch: 'b', context: 'ctx', constraints: 'con', priority: 'high' }))
    const created = await json(await post(`/api/cards/${plan.id}/convert`, { tasks: [{ title: 'Backend' }, { title: 'UI' }] }))
    expect(created).toHaveLength(2)
    expect(created[0].parent_card_id).toBe(plan.id)
    expect(created[0].card_type).toBe('build')
    expect(created[0].column_id).toBe(firstCol)
    expect(created[0].repo).toBe('r')
    expect(created[0].context).toBe('ctx')
  })

  it('skips normalized-duplicate child titles on regeneration', async () => {
    const plan = await json(await post(`/api/boards/${boardId}/cards`, { title: 'P4', columnId: firstCol, card_type: 'plan' }))
    await post(`/api/cards/${plan.id}/convert`, { tasks: [{ title: 'Tests' }] })
    const second = await json(await post(`/api/cards/${plan.id}/convert`, { tasks: [{ title: ' tests ' }, { title: 'Docs' }] }))
    expect(second).toHaveLength(1)
    expect(second[0].title).toBe('Docs')
  })

  it('rejects converting a non-plan card', async () => {
    const build = await json(await post(`/api/boards/${boardId}/cards`, { title: 'B', columnId: firstCol }))
    const res = await post(`/api/cards/${build.id}/convert`, { tasks: [{ title: 'X' }] })
    expect(res.status).toBe(400)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test --workspace=server -- convert.test.ts`
Expected: FAIL — 404/no route.

- [ ] **Step 3: Add the convert route**

In `server/src/routes/cards.ts`, before `return r` at the end of `cardsRoutes()`:

```ts
  const convertSchema = z.object({ tasks: z.array(z.object({ title: z.string().min(1) })).min(1) })

  r.post('/cards/:id/convert', async (c) => {
    const db = c.get('db')
    const id = Number(c.req.param('id'))
    const plan = db.prepare('SELECT * FROM cards WHERE id = ?').get(id) as any
    if (!plan) return c.json({ error: 'not found' }, 404)
    if (plan.card_type !== 'plan') return c.json({ error: 'card is not a plan' }, 400)
    const parsed = convertSchema.safeParse(await c.req.json())
    if (!parsed.success) return c.json({ error: 'invalid body' }, 400)

    const firstColRow = db.prepare('SELECT id FROM columns WHERE board_id = ? ORDER BY position LIMIT 1').get(plan.board_id) as { id: number } | undefined
    if (!firstColRow) return c.json({ error: 'board has no columns' }, 400)
    const firstColId = firstColRow.id

    const existing = db.prepare('SELECT title FROM cards WHERE parent_card_id = ?').all(id) as { title: string }[]
    const existingNorm = new Set(existing.map((e) => e.title.trim().toLowerCase()))

    const planLinks = db.prepare('SELECT label, url, type, position FROM card_links WHERE card_id = ? ORDER BY position').all(id) as { label: string; url: string; type: string | null; position: number }[]

    const created: any[] = []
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
      const child = db.prepare('SELECT * FROM cards WHERE id = ?').get(childId)
      created.push(child)
      publish('CardCreated', { boardId: plan.board_id, card: child })
    }
    return c.json(created, 201)
  })
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test --workspace=server -- convert.test.ts`
Expected: PASS (all convert tests).

- [ ] **Step 5: Run full server suite**

Run: `npm test --workspace=server`
Expected: all prior tests still green (75 + new).

- [ ] **Step 6: Commit**

```bash
git add server/src/routes/cards.ts server/test/convert.test.ts
git commit -m "feat(server): add plan-to-build convert endpoint"
```

---

## Task 5: Web types and api.cards.convert

**Files:**
- Modify: `web/src/types.ts`
- Modify: `web/src/api.ts`

- [ ] **Step 1: Extend types**

In `web/src/types.ts`, add to the `Card` interface:

```ts
  card_type: 'plan' | 'build'
  plan_status: 'planning' | 'review' | 'approved' | 'archived' | null
  parent_card_id: number | null
```

Add exported types and extend `CardDetail`:

```ts
export type CardType = 'plan' | 'build'
export type PlanStatus = 'planning' | 'review' | 'approved' | 'archived'

export interface CardChild {
  id: number
  title: string
  column_id: number
  column_name: string
  done: boolean
}

export interface PlanParent {
  id: number
  title: string
}
```

In `CardDetail`, add optional `children?: CardChild[]` and `parent?: PlanParent | null`.

- [ ] **Step 2: Add convert to api**

In `web/src/api.ts`, inside `api.cards`, add:

```ts
    convert: (id: number, tasks: { title: string }[]) =>
      req<Card[]>(`/cards/${id}/convert`, { method: 'POST', body: JSON.stringify({ tasks }) }),
```

- [ ] **Step 3: Typecheck**

Run: `npm run build --workspace=web`
Expected: PASS (tsc -b clean).

- [ ] **Step 4: Commit**

```bash
git add web/src/types.ts web/src/api.ts
git commit -m "feat(web): add plan/build types and convert api"
```

---

## Task 6: TaskGenDialog component

**Files:**
- Create: `web/src/components/TaskGenDialog.tsx`

- [ ] **Step 1: Create the component**

Create `web/src/components/TaskGenDialog.tsx`:

```tsx
import { useState } from 'react'
import Dialog from './Dialog'
import type { CardDetail } from '../types'

export type TaskSource = 'Heuristic' | 'Agent proposal' | 'Manual'

export function suggestTasks(card: CardDetail): string[] {
  const lines = `${card.acceptance_criteria ?? ''}\n${card.goal ?? ''}`
    .split('\n')
    .map((l) => l.replace(/^\s*([-*]|\d+[.)])\s+/, '').trim())
    .filter((l) => l.length > 0)
  const existing = new Set((card.children ?? []).map((ch) => ch.title.trim().toLowerCase()))
  const fromBullets = lines.filter((l) => !existing.has(l.toLowerCase()))
  const base = fromBullets.length > 0 ? fromBullets : ['Backend / API', 'UI', 'Tests', 'Documentation']
  return base.filter((t) => !existing.has(t.trim().toLowerCase()))
}

export default function TaskGenDialog({
  card,
  onClose,
  onGenerate,
}: {
  card: CardDetail
  onClose: () => void
  onGenerate: (titles: string[]) => void
}) {
  const [tasks, setTasks] = useState<string[]>(() => suggestTasks(card))
  const [source] = useState<TaskSource>('Heuristic')

  const update = (i: number, v: string) => setTasks((t) => t.map((x, j) => (j === i ? v : x)))
  const remove = (i: number) => setTasks((t) => t.filter((_, j) => j !== i))
  const add = () => setTasks((t) => [...t, ''])
  const valid = tasks.map((t) => t.trim()).filter((t) => t.length > 0)

  return (
    <Dialog
      title="Generate tasks"
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose}>Cancel</button>
          <button className="dialog-primary" onClick={() => onGenerate(valid)} disabled={valid.length === 0}>
            Create {valid.length} task{valid.length === 1 ? '' : 's'}
          </button>
        </>
      }
    >
      <p className="create-hint">Source: {source}</p>
      <div className="task-gen-list">
        {tasks.map((t, i) => (
          <div className="task-gen-row" key={i}>
            <input value={t} onChange={(e) => update(i, e.target.value)} placeholder="Task title" />
            <button className="ghost" onClick={() => remove(i)}>×</button>
          </div>
        ))}
      </div>
      <button onClick={add}>+ Add task</button>
    </Dialog>
  )
}
```

- [ ] **Step 2: Typecheck**

Run: `npm run build --workspace=web`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add web/src/components/TaskGenDialog.tsx
git commit -m "feat(web): add TaskGenDialog with heuristic suggestions"
```

---

## Task 7: CardDetailPanel plan/build UI

**Files:**
- Modify: `web/src/components/CardDetailPanel.tsx`

- [ ] **Step 1: Add plan_status selector, generate tasks, children checklist, parent breadcrumb**

In `CardDetailPanel.tsx`:

1. Import: `import TaskGenDialog from './TaskGenDialog'` and add `PlanStatus` to the type import.
2. Add state: `const [genOpen, setGenOpen] = useState(false)`.
3. In the Overview drawer-section, when `card.card_type === 'plan'`, render a plan_status `<select>` (options planning/review/approved/archived) calling `save('plan_status', value)`.
4. When `card.card_type === 'build' && card.parent`, render a breadcrumb button at top of panel-body: `← {card.parent.title}` calling a new `onOpenCard?(card.parent.id)` prop (add `onOpenCard?: (id: number) => void` to props; BoardPage passes `setOpenCardId`).
5. When `card.card_type === 'plan'`, add a "Tasks" drawer-section: a `Generate Tasks` button (`onClick={() => setGenOpen(true)}`) and a checklist of `card.children`:

```tsx
{card.children?.map((ch) => (
  <div className="child-row" key={ch.id}>
    <span>{ch.done ? '✓' : '○'}</span>
    <button className="link-like" onClick={() => onOpenCard?.(ch.id)}>{ch.title}</button>
  </div>
))}
```

6. Render the dialog when `genOpen`:

```tsx
{genOpen && card.card_type === 'plan' && (
  <TaskGenDialog
    card={card}
    onClose={() => setGenOpen(false)}
    onGenerate={async (titles) => {
      await api.cards.convert(card.id, titles.map((title) => ({ title })))
      setGenOpen(false)
      reload()
      toast.success('Tasks created')
    }}
  />
)}
```

- [ ] **Step 2: Typecheck**

Run: `npm run build --workspace=web`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add web/src/components/CardDetailPanel.tsx
git commit -m "feat(web): plan_status, task generation, children checklist, parent link in card detail"
```

---

## Task 8: BoardPage Plan|Build toggle and Plan view

**Files:**
- Modify: `web/src/components/BoardPage.tsx`
- Modify: `web/src/board.css`

- [ ] **Step 1: Add view toggle and filtering**

In `BoardPage.tsx`:

1. Add state: `const [view, setView] = useState<'build' | 'plan'>('build')`.
2. In the board-toolbar, add a toggle: two buttons `Build` / `Plan` setting `view`, with `aria-pressed`.
3. Build view (existing kanban): filter cards passed to lanes to `card_type === 'build'` — change each `cards.filter((c) => c.column_id === col.id)` to also require `c.card_type === 'build'`.
4. Plan view: when `view === 'plan'`, render four fixed lanes instead of `board.columns`:

```tsx
const PLAN_LANES: { key: PlanStatus; label: string }[] = [
  { key: 'planning', label: 'Planning' },
  { key: 'review', label: 'Review' },
  { key: 'approved', label: 'Approved' },
  { key: 'archived', label: 'Archived' },
]
```

Render plan cards (`cards.filter((c) => c.card_type === 'plan' && c.plan_status === lane.key)`) as simple cards with title, child rollup (`done/total` + progress bar), and a 🟢 Ready To Close badge when total > 0 and done === total. Clicking opens `setOpenCardId`. Use a `<select>` on each plan card (or dnd) to change `plan_status` via `api.cards.update`. A `+ New plan` button creates a plan via `api.cards.create(board.id, { title, columnId: board.columns[0].id, card_type: 'plan' })` then opens it.

> Rollup counts come from each plan's children; fetch via `api.cards.get(plan.id)` lazily or compute from a `cards`-derived map of `parent_card_id`. Prefer computing from the already-loaded `cards` list: a child is done if its `column_id` matches the done column (`doneCol` already derived in BoardPage via `columnByName('done')` or last column).

- [ ] **Step 2: Add CSS**

In `web/src/board.css`, append styles for `.view-toggle`, `.plan-lane`, `.plan-card`, `.rollup-bar`, `.rollup-fill`, `.ready-badge`, `.child-row`, `.task-gen-row`, `.link-like`.

- [ ] **Step 3: Typecheck and run**

Run: `npm run build --workspace=web`
Expected: PASS.

- [ ] **Step 4: Manual smoke (optional)**

Run: `npm run dev`, create a plan, generate tasks, verify children appear in Build view Backlog and rollup shows on the plan.

- [ ] **Step 5: Commit**

```bash
git add web/src/components/BoardPage.tsx web/src/board.css
git commit -m "feat(web): Plan|Build view toggle and plan lanes with rollup"
```

---

## Task 9: Final validation

- [ ] **Step 1: Full test suite**

Run: `npm test`
Expected: all server tests pass (75 existing + convert/db additions).

- [ ] **Step 2: Web build**

Run: `npm run build --workspace=web`
Expected: tsc -b + vite build clean.

- [ ] **Step 3: Confirm no browser dialogs regressed**

Run: `rg "prompt\(|confirm\(|alert\(" web/src`
Expected: zero matches.
