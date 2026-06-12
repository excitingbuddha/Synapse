# Agent Questions Workflow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let agents ask humans questions on a card via MCP, surface them in Synapse with a "Needs Human Input" badge, let humans answer in the card panel, and let agents read answers back via MCP.

**Architecture:** New `card_questions` table (one row per question, lifecycle `open`/`answered`/`dismissed`). REST routes in a new `questions.ts` sub-app drive the UI; three MCP tools (`ask_question`, `get_questions`, `get_open_questions`) are the agent interface. Board card payload gains `open_question_count` for the badge; card detail gains a `questions` array. Three new realtime events make the panel auto-refresh.

**Tech Stack:** TypeScript, Hono, better-sqlite3, zod, vitest (server); React/Vite (web, no test runner — verified via build + tsc).

---

## File Structure

- **Create** `server/src/routes/questions.ts` — REST sub-app (GET/POST `/cards/:id/questions`, PATCH `/questions/:id`).
- **Modify** `server/src/db.ts` — add `card_questions` table.
- **Modify** `server/src/realtime/events.ts` — add 3 event types.
- **Modify** `server/src/app.ts` — mount `questionsRoutes()`.
- **Modify** `server/src/routes/cards.ts` — `open_question_count` on board list; `questions` on detail.
- **Modify** `server/src/mcp/tools.ts` — 3 MCP tools.
- **Modify** `server/test/mcp.test.ts` — MCP tool tests.
- **Create** `server/test/questions.test.ts` — REST + board-surface tests.
- **Modify** `web/src/types.ts`, `web/src/api.ts`, `web/src/components/CardItem.tsx`, `web/src/components/CardDetailPanel.tsx`, `web/src/index.css` — UI.

---

## Task 1: Database table

**Files:**
- Modify: `server/src/db.ts` (after the `card_links` CREATE TABLE, before the `db.exec` template closes)
- Test: `server/test/db.test.ts`

- [ ] **Step 1: Write the failing test**

Add to `server/test/db.test.ts`:

```ts
it('creates the card_questions table', () => {
  const db = initDb(':memory:')
  const cols = db.prepare("PRAGMA table_info(card_questions)").all() as { name: string }[]
  const names = cols.map((c) => c.name)
  expect(names).toEqual(
    expect.arrayContaining([
      'id', 'card_id', 'question', 'context', 'answer', 'status',
      'asked_by', 'answered_by', 'created_at', 'answered_at', 'updated_at',
    ]),
  )
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test --workspace=server -- db.test.ts -t "card_questions"`
Expected: FAIL (table_info returns empty array).

- [ ] **Step 3: Add the table**

In `server/src/db.ts`, immediately after the `card_links` `CREATE TABLE IF NOT EXISTS (...)` block and before the closing of the `db.exec(\`...\`)` template literal, add:

```sql
CREATE TABLE IF NOT EXISTS card_questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  context TEXT,
  answer TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','answered','dismissed')),
  asked_by TEXT,
  answered_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  answered_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test --workspace=server -- db.test.ts -t "card_questions"`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/db.ts server/test/db.test.ts
git commit -m "feat: add card_questions table"
```

---

## Task 2: Realtime event types

**Files:**
- Modify: `server/src/realtime/events.ts:1-17` (the `EVENT_TYPES` array)

- [ ] **Step 1: Add the event types**

In `server/src/realtime/events.ts`, add three entries to the `EVENT_TYPES` array (after `'OpenCodeExported'`):

```ts
  'QuestionAsked',
  'QuestionAnswered',
  'QuestionDismissed',
```

- [ ] **Step 2: Verify it compiles**

Run: `npx tsc --noEmit -p server/tsconfig.json`
Expected: exit 0.

- [ ] **Step 3: Commit**

```bash
git add server/src/realtime/events.ts
git commit -m "feat: add question realtime event types"
```

---

## Task 3: REST routes

**Files:**
- Create: `server/src/routes/questions.ts`
- Modify: `server/src/app.ts`
- Test: `server/test/questions.test.ts`

- [ ] **Step 1: Write the failing test**

Create `server/test/questions.test.ts`:

```ts
import { describe, it, expect, beforeEach } from 'vitest'
import { initDb } from '../src/db'
import { createApp } from '../src/app'

let app: ReturnType<typeof createApp>
let boardId: number
let cardId: number

async function post(path: string, body: unknown) {
  return app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}
async function patch(path: string, body: unknown) {
  return app.request(path, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

beforeEach(async () => {
  const db = initDb(':memory:')
  app = createApp(db)
  const board = await (await post('/api/boards', { name: 'B' })).json()
  boardId = board.id
  const card = await (await post(`/api/boards/${boardId}/cards`, { title: 'C' })).json()
  cardId = card.id
})

describe('questions REST', () => {
  it('creates an open question', async () => {
    const res = await post(`/api/cards/${cardId}/questions`, { question: 'Which branch?' })
    expect(res.status).toBe(201)
    const q = await res.json()
    expect(q.question).toBe('Which branch?')
    expect(q.status).toBe('open')
  })

  it('lists questions for a card', async () => {
    await post(`/api/cards/${cardId}/questions`, { question: 'Q1' })
    const res = await app.request(`/api/cards/${cardId}/questions`)
    const list = await res.json()
    expect(list).toHaveLength(1)
    expect(list[0].question).toBe('Q1')
  })

  it('answering sets status answered and answered_at', async () => {
    const q = await (await post(`/api/cards/${cardId}/questions`, { question: 'Q' })).json()
    const res = await patch(`/api/questions/${q.id}`, { answer: 'use develop', answered_by: 'Mike' })
    const updated = await res.json()
    expect(updated.status).toBe('answered')
    expect(updated.answer).toBe('use develop')
    expect(updated.answered_by).toBe('Mike')
    expect(updated.answered_at).toBeTruthy()
  })

  it('dismissing sets status dismissed', async () => {
    const q = await (await post(`/api/cards/${cardId}/questions`, { question: 'Q' })).json()
    const updated = await (await patch(`/api/questions/${q.id}`, { status: 'dismissed' })).json()
    expect(updated.status).toBe('dismissed')
  })

  it('reopening clears the answer fields', async () => {
    const q = await (await post(`/api/cards/${cardId}/questions`, { question: 'Q' })).json()
    await patch(`/api/questions/${q.id}`, { answer: 'x', answered_by: 'Mike' })
    const reopened = await (await patch(`/api/questions/${q.id}`, { status: 'open' })).json()
    expect(reopened.status).toBe('open')
    expect(reopened.answer).toBeNull()
    expect(reopened.answered_at).toBeNull()
    expect(reopened.answered_by).toBeNull()
  })

  it('rejects an empty question with 400', async () => {
    const res = await post(`/api/cards/${cardId}/questions`, { question: '' })
    expect(res.status).toBe(400)
  })

  it('returns 404 for a question that does not exist', async () => {
    const res = await patch('/api/questions/99999', { answer: 'x' })
    expect(res.status).toBe(404)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test --workspace=server -- questions.test.ts`
Expected: FAIL (route not mounted; 404s everywhere).

- [ ] **Step 3: Create the routes file**

Create `server/src/routes/questions.ts`:

```ts
import { Hono } from 'hono'
import { z } from 'zod'
import type { Env } from '../app'
import { publish } from '../realtime/publisher'

const createSchema = z.object({
  question: z.string().min(1),
  context: z.string().optional(),
  asked_by: z.string().optional(),
})

const patchSchema = z.object({
  answer: z.string().optional(),
  answered_by: z.string().optional(),
  status: z.enum(['open', 'answered', 'dismissed']).optional(),
})

export function questionsRoutes() {
  const r = new Hono<Env>()

  r.get('/cards/:id/questions', (c) => {
    const db = c.get('db')
    const cardId = Number(c.req.param('id'))
    const card = db.prepare('SELECT id FROM cards WHERE id = ?').get(cardId)
    if (!card) return c.json({ error: 'card not found' }, 404)
    const rows = db
      .prepare('SELECT * FROM card_questions WHERE card_id = ? ORDER BY created_at, id')
      .all(cardId)
    return c.json(rows)
  })

  r.post('/cards/:id/questions', async (c) => {
    const body = createSchema.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) return c.json({ error: body.error.flatten() }, 400)
    const db = c.get('db')
    const cardId = Number(c.req.param('id'))
    const card = db.prepare('SELECT id, board_id FROM cards WHERE id = ?').get(cardId) as
      | { id: number; board_id: number }
      | undefined
    if (!card) return c.json({ error: 'card not found' }, 404)
    const info = db
      .prepare(
        'INSERT INTO card_questions (card_id, question, context, asked_by) VALUES (?, ?, ?, ?)',
      )
      .run(cardId, body.data.question, body.data.context ?? null, body.data.asked_by ?? null)
    const question = db
      .prepare('SELECT * FROM card_questions WHERE id = ?')
      .get(info.lastInsertRowid as number)
    publish('QuestionAsked', { boardId: card.board_id, cardId: card.id, question })
    return c.json(question, 201)
  })

  r.patch('/questions/:id', async (c) => {
    const body = patchSchema.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) return c.json({ error: body.error.flatten() }, 400)
    const db = c.get('db')
    const id = Number(c.req.param('id'))
    const existing = db.prepare('SELECT * FROM card_questions WHERE id = ?').get(id) as
      | { id: number; card_id: number }
      | undefined
    if (!existing) return c.json({ error: 'question not found' }, 404)

    const { answer, answered_by, status } = body.data
    let event: 'QuestionAnswered' | 'QuestionDismissed' | 'QuestionAsked' = 'QuestionAnswered'

    if (status === 'dismissed') {
      db.prepare(
        "UPDATE card_questions SET status = 'dismissed', updated_at = datetime('now') WHERE id = ?",
      ).run(id)
      event = 'QuestionDismissed'
    } else if (status === 'open') {
      db.prepare(
        "UPDATE card_questions SET status = 'open', answer = NULL, answered_by = NULL, answered_at = NULL, updated_at = datetime('now') WHERE id = ?",
      ).run(id)
      event = 'QuestionAsked'
    } else if (answer !== undefined) {
      db.prepare(
        "UPDATE card_questions SET answer = ?, answered_by = ?, status = 'answered', answered_at = datetime('now'), updated_at = datetime('now') WHERE id = ?",
      ).run(answer, answered_by ?? null, id)
      event = 'QuestionAnswered'
    } else {
      db.prepare("UPDATE card_questions SET updated_at = datetime('now') WHERE id = ?").run(id)
    }

    const card = db.prepare('SELECT board_id FROM cards WHERE id = ?').get(existing.card_id) as {
      board_id: number
    }
    const question = db.prepare('SELECT * FROM card_questions WHERE id = ?').get(id)
    publish(event, { boardId: card.board_id, cardId: existing.card_id, question })
    return c.json(question)
  })

  return r
}
```

- [ ] **Step 4: Mount the routes**

In `server/src/app.ts`, add the import near the other route imports:

```ts
import { questionsRoutes } from './routes/questions'
```

And add the mount alongside the other `app.route('/api', ...)` calls:

```ts
app.route('/api', questionsRoutes())
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npm test --workspace=server -- questions.test.ts`
Expected: PASS (7 tests).

- [ ] **Step 6: Commit**

```bash
git add server/src/routes/questions.ts server/src/app.ts server/test/questions.test.ts
git commit -m "feat: add questions REST routes"
```

---

## Task 4: Card payload integration

**Files:**
- Modify: `server/src/routes/cards.ts` (board list ~73-78; detail ~156-177)
- Test: `server/test/questions.test.ts`

- [ ] **Step 1: Write the failing test**

Add to `server/test/questions.test.ts` inside `describe('questions REST', ...)`:

```ts
it('board cards include open_question_count', async () => {
  await post(`/api/cards/${cardId}/questions`, { question: 'Q1' })
  const q2 = await (await post(`/api/cards/${cardId}/questions`, { question: 'Q2' })).json()
  await patch(`/api/questions/${q2.id}`, { status: 'dismissed' })
  const cards = await (await app.request(`/api/boards/${boardId}/cards`)).json()
  const target = cards.find((c: { id: number }) => c.id === cardId)
  expect(target.open_question_count).toBe(1)
})

it('card detail includes questions array', async () => {
  await post(`/api/cards/${cardId}/questions`, { question: 'Q1' })
  const detail = await (await app.request(`/api/cards/${cardId}`)).json()
  expect(detail.questions).toHaveLength(1)
  expect(detail.questions[0].question).toBe('Q1')
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test --workspace=server -- questions.test.ts -t "open_question_count"`
Expected: FAIL (`open_question_count` undefined).

- [ ] **Step 3: Add open_question_count to the board list query**

In `server/src/routes/cards.ts`, replace the board cards query (the `SELECT * FROM cards WHERE board_id = ? ORDER BY column_id, position`) with:

```ts
const rows = db
  .prepare(
    `SELECT *, (SELECT COUNT(*) FROM card_questions q WHERE q.card_id = cards.id AND q.status = 'open') AS open_question_count
     FROM cards WHERE board_id = ? ORDER BY column_id, position`,
  )
  .all(boardId)
```

(Use the existing board-id variable name already in scope at that line.)

- [ ] **Step 4: Add questions to the detail response**

In `server/src/routes/cards.ts` in `GET /cards/:id`, after the `links` are selected and before the return, add:

```ts
const questions = db
  .prepare('SELECT * FROM card_questions WHERE card_id = ? ORDER BY created_at, id')
  .all(id)
```

Then include `questions` in BOTH returned objects (the plan branch `{ ...card, links, children }` and the build/default branch `{ ...card, links, parent }`), e.g. `{ ...card, links, questions, children }` and `{ ...card, links, questions, parent }`. If there is a plain `{ ...card, links }` return for non-plan/non-build, add `questions` there too.

- [ ] **Step 5: Run tests to verify they pass**

Run: `npm test --workspace=server -- questions.test.ts`
Expected: PASS (9 tests).

- [ ] **Step 6: Commit**

```bash
git add server/src/routes/cards.ts server/test/questions.test.ts
git commit -m "feat: expose open_question_count and questions on card payloads"
```

---

## Task 5: MCP tools

**Files:**
- Modify: `server/src/mcp/tools.ts` (append after `mark_card_done`, before `registerTools` closes)
- Test: `server/test/mcp.test.ts`

- [ ] **Step 1: Write the failing test**

Add to `server/test/mcp.test.ts` (a new `describe` block; uses the existing `callTool` harness and `cardId`/`workerId` from `beforeEach`):

```ts
describe('agent questions', () => {
  it('ask_question creates an open question defaulting asked_by to worker name', async () => {
    await callTool('claim_card', { card_id: cardId, worker_id: workerId })
    const { payload } = await callTool('ask_question', {
      card_id: cardId,
      question: 'Which branch?',
      context: 'main or develop?',
    })
    expect(payload.question).toBe('Which branch?')
    expect(payload.status).toBe('open')
    expect(payload.context).toBe('main or develop?')
    expect(payload.asked_by).toBeTruthy()
  })

  it('get_open_questions returns only open questions', async () => {
    const { payload: q } = await callTool('ask_question', { card_id: cardId, question: 'Q1' })
    await callTool('ask_question', { card_id: cardId, question: 'Q2' })
    await post(`/api/questions/${q.id}`, { answer: 'done' }) // answer Q1 via REST PATCH? see note
    const { payload } = await callTool('get_open_questions', { card_id: cardId })
    expect(Array.isArray(payload)).toBe(true)
    expect(payload.every((x: { status: string }) => x.status === 'open')).toBe(true)
  })

  it('get_questions buckets by status', async () => {
    await callTool('ask_question', { card_id: cardId, question: 'Q1' })
    const { payload } = await callTool('get_questions', { card_id: cardId })
    expect(payload).toHaveProperty('open')
    expect(payload).toHaveProperty('answered')
    expect(payload).toHaveProperty('dismissed')
    expect(payload.open.length).toBeGreaterThanOrEqual(1)
  })
})
```

Note for Step 1: the `post` helper in `mcp.test.ts` performs HTTP POST, not PATCH. To answer a question in the `get_open_questions` test, do it directly against the db the harness uses, OR simplify the test to assert that two freshly-asked questions both come back open and none are answered. Use this simpler version for the middle test to avoid coupling to PATCH:

```ts
  it('get_open_questions returns only open questions', async () => {
    await callTool('ask_question', { card_id: cardId, question: 'Q1' })
    await callTool('ask_question', { card_id: cardId, question: 'Q2' })
    const { payload } = await callTool('get_open_questions', { card_id: cardId })
    expect(payload).toHaveLength(2)
    expect(payload.every((x: { status: string }) => x.status === 'open')).toBe(true)
  })
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test --workspace=server -- mcp.test.ts -t "agent questions"`
Expected: FAIL (tools not registered).

- [ ] **Step 3: Add the MCP tools**

In `server/src/mcp/tools.ts`, after the `mark_card_done` tool registration and before `registerTools` closes, add:

```ts
  server.registerTool(
    'ask_question',
    {
      description:
        'Ask a human a question about a card. Surfaces the card as needing human input. Returns the created question.',
      inputSchema: {
        card_id: z.number(),
        question: z.string(),
        context: z.string().optional(),
        asked_by: z.string().optional(),
      },
    },
    async ({ card_id, question, context, asked_by }) => {
      const card = getCard(db, card_id)
      if (!card) return err(`card ${card_id} not found`)
      const worker = card.worker_id
        ? (db.prepare('SELECT name FROM workers WHERE id = ?').get(card.worker_id) as
            | { name: string }
            | undefined)
        : undefined
      const who = asked_by ?? worker?.name ?? null
      const info = db
        .prepare(
          'INSERT INTO card_questions (card_id, question, context, asked_by) VALUES (?, ?, ?, ?)',
        )
        .run(card_id, question, context ?? null, who)
      const row = db
        .prepare('SELECT * FROM card_questions WHERE id = ?')
        .get(info.lastInsertRowid as number)
      publish('QuestionAsked', { boardId: card.board_id, cardId: card_id, question: row })
      return ok(row)
    },
  )

  server.registerTool(
    'get_questions',
    {
      description:
        'Get all questions for a card, grouped by status (open, answered, dismissed).',
      inputSchema: { card_id: z.number() },
    },
    async ({ card_id }) => {
      const card = getCard(db, card_id)
      if (!card) return err(`card ${card_id} not found`)
      const rows = db
        .prepare('SELECT * FROM card_questions WHERE card_id = ? ORDER BY created_at, id')
        .all(card_id) as { status: string }[]
      return ok({
        open: rows.filter((q) => q.status === 'open'),
        answered: rows.filter((q) => q.status === 'answered'),
        dismissed: rows.filter((q) => q.status === 'dismissed'),
      })
    },
  )

  server.registerTool(
    'get_open_questions',
    {
      description: 'Get only the unresolved (open) questions for a card.',
      inputSchema: { card_id: z.number() },
    },
    async ({ card_id }) => {
      const card = getCard(db, card_id)
      if (!card) return err(`card ${card_id} not found`)
      const rows = db
        .prepare(
          "SELECT * FROM card_questions WHERE card_id = ? AND status = 'open' ORDER BY created_at, id",
        )
        .all(card_id)
      return ok(rows)
    },
  )
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test --workspace=server -- mcp.test.ts -t "agent questions"`
Expected: PASS (3 tests).

- [ ] **Step 5: Run the full mcp suite (no regressions)**

Run: `npm test --workspace=server -- mcp.test.ts`
Expected: all PASS.

- [ ] **Step 6: Commit**

```bash
git add server/src/mcp/tools.ts server/test/mcp.test.ts
git commit -m "feat: add ask_question/get_questions/get_open_questions MCP tools"
```

---

## Task 6: Frontend types and API client

**Files:**
- Modify: `web/src/types.ts`, `web/src/api.ts`

- [ ] **Step 1: Add types**

In `web/src/types.ts` add:

```ts
export type QuestionStatus = 'open' | 'answered' | 'dismissed'

export interface CardQuestion {
  id: number
  card_id: number
  question: string
  context: string | null
  answer: string | null
  status: QuestionStatus
  asked_by: string | null
  answered_by: string | null
  created_at: string
  answered_at: string | null
  updated_at: string
}
```

Add `open_question_count?: number` to the `Card` interface, and `questions?: CardQuestion[]` to the `CardDetail` interface.

- [ ] **Step 2: Add API client methods**

In `web/src/api.ts`, ensure `CardQuestion` and `QuestionStatus` are imported in the type import on line 1, then add to the `api` object:

```ts
  questions: {
    list: (cardId: number) => req<CardQuestion[]>(`/cards/${cardId}/questions`),
    create: (cardId: number, data: { question: string; context?: string; asked_by?: string }) =>
      req<CardQuestion>(`/cards/${cardId}/questions`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    update: (
      id: number,
      data: { answer?: string; answered_by?: string; status?: QuestionStatus },
    ) =>
      req<CardQuestion>(`/questions/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(data),
      }),
  },
```

- [ ] **Step 3: Verify it compiles**

Run: `npx tsc --noEmit -p web/tsconfig.json`
Expected: exit 0 (unused imports are fine until Task 7/8 consume them; if tsc flags unused, proceed to those tasks before committing).

- [ ] **Step 4: Commit**

```bash
git add web/src/types.ts web/src/api.ts
git commit -m "feat: add question types and api client"
```

---

## Task 7: Board card badge

**Files:**
- Modify: `web/src/components/CardItem.tsx`, `web/src/index.css`

- [ ] **Step 1: Add the badge**

In `web/src/components/CardItem.tsx`, inside the `card-meta` block, add a badge that renders only when there are open questions:

```tsx
{card.open_question_count ? (
  <span className="badge needs-input" title="Needs Human Input">
    ❓ {card.open_question_count}
  </span>
) : null}
```

- [ ] **Step 2: Add styling**

In `web/src/index.css` add:

```css
.badge.needs-input {
  background: #f59e0b;
  color: #1a1a1a;
  border-radius: 4px;
  padding: 0 6px;
  font-size: 11px;
  font-weight: 600;
}
```

- [ ] **Step 3: Verify build**

Run: `npm run build --workspace=web`
Expected: build succeeds.

- [ ] **Step 4: Commit**

```bash
git add web/src/components/CardItem.tsx web/src/index.css
git commit -m "feat: show Needs Human Input badge on cards"
```

---

## Task 8: Agent Questions panel section

**Files:**
- Modify: `web/src/components/CardDetailPanel.tsx`

- [ ] **Step 1: Add answer-input state**

Near the other `useState` hooks in the component, add state to track per-question answer drafts and an optional answered_by name:

```tsx
const [answerDrafts, setAnswerDrafts] = useState<Record<number, string>>({})
const [answeredBy, setAnsweredBy] = useState('')
```

- [ ] **Step 2: Add handlers**

Inside the component, add:

```tsx
const submitAnswer = (id: number) => {
  const answer = (answerDrafts[id] ?? '').trim()
  if (!answer) return
  api.questions
    .update(id, { answer, answered_by: answeredBy.trim() || undefined })
    .then(() => {
      setAnswerDrafts((d) => ({ ...d, [id]: '' }))
      reload()
    })
}
const setQuestionStatus = (id: number, status: 'open' | 'dismissed') => {
  api.questions.update(id, { status }).then(reload)
}
```

- [ ] **Step 3: Render the section**

Above the "Links & Notes" `<details>` section, add:

```tsx
<details className="drawer-section questions" open>
  <summary>Agent Questions ({card.questions?.length ?? 0})</summary>
  <ul className="questions-list">
    {(card.questions ?? []).map((q) => (
      <li key={q.id} className={`question question-${q.status}`}>
        <div className="question-text">{q.question}</div>
        {q.context && <div className="question-context">{q.context}</div>}
        <div className="question-meta">
          <span className="chip">{q.status}</span>
          {q.asked_by && <span>asked by {q.asked_by}</span>}
          <span>{q.created_at}</span>
        </div>
        {q.status === 'open' ? (
          <div className="question-answer-form">
            <textarea
              placeholder="Answer…"
              value={answerDrafts[q.id] ?? ''}
              onChange={(e) =>
                setAnswerDrafts((d) => ({ ...d, [q.id]: e.target.value }))
              }
            />
            <div className="question-actions">
              <button onClick={() => submitAnswer(q.id)}>Answer</button>
              <button className="ghost" onClick={() => setQuestionStatus(q.id, 'dismissed')}>
                Dismiss
              </button>
            </div>
          </div>
        ) : (
          <div className="question-answered">
            {q.answer && <div className="question-answer">{q.answer}</div>}
            {q.answered_by && <div className="question-meta">answered by {q.answered_by}</div>}
            <button className="ghost" onClick={() => setQuestionStatus(q.id, 'open')}>
              Reopen
            </button>
          </div>
        )}
      </li>
    ))}
    {(card.questions?.length ?? 0) === 0 && <li className="empty">No questions yet.</li>}
  </ul>
  <input
    className="answered-by"
    placeholder="Your name (optional)"
    value={answeredBy}
    onChange={(e) => setAnsweredBy(e.target.value)}
  />
</details>
```

- [ ] **Step 4: Verify build**

Run: `npm run build --workspace=web`
Expected: build succeeds.

- [ ] **Step 5: Commit**

```bash
git add web/src/components/CardDetailPanel.tsx
git commit -m "feat: add Agent Questions section to card detail panel"
```

---

## Task 9: Full validation

**Files:** none (verification only)

- [ ] **Step 1: Run the full server test suite**

Run: `npm test --workspace=server`
Expected: all files pass (existing + new questions/mcp/db tests).

- [ ] **Step 2: Typecheck and build web**

Run: `npm run build --workspace=web`
Expected: `tsc -b` clean, `vite build` succeeds.

- [ ] **Step 3: Server typecheck**

Run: `npx tsc --noEmit -p server/tsconfig.json`
Expected: exit 0.

- [ ] **Step 4: Manual smoke (with `npm run dev` running)**

- Call `ask_question` via MCP for a claimed card → board card shows `❓ 1`; panel shows the question.
- Answer the question in the panel → badge clears; question moves to answered with the stored answer.
- Call `get_open_questions` via MCP → empty; `get_questions` → question under `answered`.
- Dismiss a second question → badge does not count it.

---

## Self-Review

**Spec coverage:** table (T1), events (T2), REST GET/POST/PATCH + lifecycle (T3), open_question_count + detail questions (T4), 3 MCP tools with asked_by default (T5), types/api (T6), board badge (T7), panel section with answer/dismiss/reopen (T8), tests across MCP/REST/board-surface (T1,T3,T4,T5), full validation (T9). All spec sections covered.

**Placeholder scan:** No TBD/TODO; all code blocks complete. The `get_open_questions` test has two variants — use the simpler second variant (no PATCH coupling).

**Type consistency:** `CardQuestion`/`QuestionStatus` defined in T6 and consumed identically in api.ts (T6), CardItem (T7, `open_question_count`), CardDetailPanel (T8, `card.questions`). Event names `QuestionAsked`/`QuestionAnswered`/`QuestionDismissed` consistent across T2/T3/T5. REST payload field names match table columns from T1.
