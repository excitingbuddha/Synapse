# Agent Request Notifications Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Notify users via a TopNav bell + toasts when agents create questions or review requests, derived from open `card_questions` rows — no new table.

**Architecture:** One new read-only endpoint `GET /api/boards/:id/questions?status=open` (joins `card_questions` to `cards` for the card title). Web: a `useNotifications(boardId)` hook seeds from that endpoint and updates via existing websocket events (`QuestionAsked`/`ReviewRequested` add + toast; `QuestionAnswered`/`ReviewResolved`/`QuestionDismissed` remove). A `NotificationBell` in TopNav shows unread count (localStorage per-board seen-set) and a dropdown; clicking an item navigates to `/board/:id?card=:cardId`, and BoardPage seeds its `openCardId` state from the `?card=` search param.

**Tech Stack:** Hono + better-sqlite3 + vitest (server); React 18 + react-router-dom v6 + native WebSocket (web).

**Spec:** `docs/superpowers/specs/2026-06-12-agent-request-notifications-design.md`

---

## File map

- Modify: `server/src/routes/questions.ts` — add board-scoped open-questions GET.
- Create: `server/test/notifications.test.ts` — endpoint tests.
- Modify: `web/src/types.ts` — add `BoardQuestion` type (CardQuestion + `card_title`).
- Modify: `web/src/api.ts` — add `api.questions.openForBoard`.
- Create: `web/src/realtime/useNotifications.ts` — hook (fetch + realtime + seen-set).
- Create: `web/src/components/NotificationBell.tsx` — bell + dropdown.
- Create: `web/src/components/notifications.css` — bell/dropdown styles.
- Modify: `web/src/components/TopNav.tsx` — render bell after `.spacer`.
- Modify: `web/src/components/BoardPage.tsx` — seed `openCardId` from `?card=`.
- Modify: `README.md` — document notifications under Agent Questions docs.

---

### Task 1: Server endpoint `GET /api/boards/:id/questions`

**Files:**
- Test: `server/test/notifications.test.ts` (create)
- Modify: `server/src/routes/questions.ts`

- [ ] **Step 1: Write the failing tests**

Create `server/test/notifications.test.ts`:

```ts
import { describe, it, expect, beforeEach } from 'vitest'
import { createDb } from '../src/db'
import { createApp } from '../src/app'

type App = ReturnType<typeof createApp>

describe('GET /api/boards/:id/questions', () => {
  let app: App
  let boardId: number
  let cardId: number
  let otherBoardId: number
  let otherCardId: number

  const post = (path: string, body: unknown) =>
    app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  const patch = (path: string, body: unknown) =>
    app.request(path, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })

  async function makeCard(bId: number, title: string): Promise<number> {
    const boardRes = await app.request(`/api/boards/${bId}`)
    const board = await boardRes.json()
    const colId = board.columns[0].id
    const res = await post(`/api/boards/${bId}/cards`, { title, columnId: colId })
    const card = await res.json()
    return card.id
  }

  beforeEach(async () => {
    const db = createDb(':memory:')
    app = createApp(db)
    const b1 = await (await post('/api/boards', { name: 'B1' })).json()
    boardId = b1.id
    const b2 = await (await post('/api/boards', { name: 'B2' })).json()
    otherBoardId = b2.id
    cardId = await makeCard(boardId, 'Card One')
    otherCardId = await makeCard(otherBoardId, 'Other Card')
  })

  it('returns open questions and reviews with card_title', async () => {
    await post(`/api/cards/${cardId}/questions`, { question: 'Q1?', asked_by: 'agent-a' })
    await post(`/api/cards/${cardId}/reviews`, { question: 'Review me', asked_by: 'agent-b' })

    const res = await app.request(`/api/boards/${boardId}/questions?status=open`)
    expect(res.status).toBe(200)
    const rows = await res.json()
    expect(rows).toHaveLength(2)
    expect(rows[0].card_title).toBe('Card One')
    expect(rows[0].card_id).toBe(cardId)
    const kinds = rows.map((r: { kind: string }) => r.kind).sort()
    expect(kinds).toEqual(['question', 'review'])
  })

  it('excludes non-open questions', async () => {
    const q = await (await post(`/api/cards/${cardId}/questions`, { question: 'Q1?' })).json()
    await post(`/api/cards/${cardId}/questions`, { question: 'Q2?' })
    await patch(`/api/questions/${q.id}`, { answer: 'done', answered_by: 'me' })

    const res = await app.request(`/api/boards/${boardId}/questions?status=open`)
    const rows = await res.json()
    expect(rows).toHaveLength(1)
    expect(rows[0].question).toBe('Q2?')
  })

  it('scopes to the board', async () => {
    await post(`/api/cards/${cardId}/questions`, { question: 'mine' })
    await post(`/api/cards/${otherCardId}/questions`, { question: 'theirs' })

    const res = await app.request(`/api/boards/${boardId}/questions?status=open`)
    const rows = await res.json()
    expect(rows).toHaveLength(1)
    expect(rows[0].question).toBe('mine')
  })

  it('defaults to open status when no query param', async () => {
    const q = await (await post(`/api/cards/${cardId}/questions`, { question: 'Q1?' })).json()
    await patch(`/api/questions/${q.id}`, { answer: 'done' })
    const res = await app.request(`/api/boards/${boardId}/questions`)
    const rows = await res.json()
    expect(rows).toHaveLength(0)
  })

  it('404s for unknown board', async () => {
    const res = await app.request('/api/boards/9999/questions')
    expect(res.status).toBe(404)
  })
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test --workspace=server -- notifications`
Expected: FAIL — 404s on `/api/boards/:id/questions` (route not found), assertions fail.

- [ ] **Step 3: Implement the endpoint**

In `server/src/routes/questions.ts`, inside `questionsRoutes()` add (before the existing `POST /cards/:id/questions` handlers is fine; follow the file's existing style — `const db = c.get('db')`, 404 JSON `{ error: ... }` matching how the card-not-found case is written in this file):

```ts
r.get('/boards/:id/questions', (c) => {
  const db = c.get('db')
  const boardId = Number(c.req.param('id'))
  const board = db.prepare('SELECT id FROM boards WHERE id = ?').get(boardId)
  if (!board) return c.json({ error: 'board not found' }, 404)
  const status = c.req.query('status') ?? 'open'
  const rows = db
    .prepare(
      `SELECT q.*, c.title AS card_title
       FROM card_questions q
       JOIN cards c ON c.id = q.card_id
       WHERE c.board_id = ? AND q.status = ?
       ORDER BY q.created_at DESC, q.id DESC`
    )
    .all(boardId, status)
  return c.json(rows)
})
```

Note: match the exact error-payload shape used by the existing 404s in this file (check the card-not-found handler and copy its shape).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test --workspace=server -- notifications`
Expected: 5 tests PASS.

Run: `npm test --workspace=server`
Expected: full suite PASS (no regressions).

- [ ] **Step 5: Commit**

```bash
git add server/src/routes/questions.ts server/test/notifications.test.ts
git commit -m "feat: add board-scoped open questions endpoint"
```

---

### Task 2: Web type + API client

**Files:**
- Modify: `web/src/types.ts`
- Modify: `web/src/api.ts`

- [ ] **Step 1: Add `BoardQuestion` type**

In `web/src/types.ts`, next to the existing `CardQuestion` type:

```ts
export type BoardQuestion = CardQuestion & {
  card_title?: string
}
```

(`card_title` is optional because realtime `QuestionAsked`/`ReviewRequested`
payloads carry the bare `card_questions` row without the join; the endpoint
always includes it. Consumers must use the `?? '#' + card_id` fallback.)

```ts
```

- [ ] **Step 2: Add API method**

In `web/src/api.ts`, inside the `api.questions` object (alongside the existing `list`), add:

```ts
openForBoard: (boardId: number) =>
  req<BoardQuestion[]>(`/boards/${boardId}/questions?status=open`),
```

Import `BoardQuestion` from `./types` in the existing type import.

- [ ] **Step 3: Typecheck**

Run: `npx tsc -b web`
Expected: clean.

- [ ] **Step 4: Commit**

```bash
git add web/src/types.ts web/src/api.ts
git commit -m "feat: add BoardQuestion type and openForBoard api"
```

---

### Task 3: `useNotifications` hook

**Files:**
- Create: `web/src/realtime/useNotifications.ts`

- [ ] **Step 1: Implement the hook**

Create `web/src/realtime/useNotifications.ts`:

```ts
import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import type { BoardQuestion } from '../types'
import { useRealtimeEvents } from './useRealtime'
import { useToast } from '../components/Toast'

const seenKey = (boardId: number) => `synapse.notifications.seen.${boardId}`

function loadSeen(boardId: number): Set<number> {
  try {
    const raw = localStorage.getItem(seenKey(boardId))
    if (!raw) return new Set()
    return new Set(JSON.parse(raw) as number[])
  } catch {
    return new Set()
  }
}

function saveSeen(boardId: number, seen: Set<number>) {
  try {
    localStorage.setItem(seenKey(boardId), JSON.stringify([...seen]))
  } catch {
    // ignore storage failures; everything stays unread
  }
}

export function useNotifications(boardId: number | null) {
  const [items, setItems] = useState<BoardQuestion[]>([])
  const [seen, setSeen] = useState<Set<number>>(new Set())
  const toast = useToast()

  useEffect(() => {
    if (!boardId) {
      setItems([])
      return
    }
    setSeen(loadSeen(boardId))
    let cancelled = false
    api.questions
      .openForBoard(boardId)
      .then((rows) => {
        if (!cancelled) setItems(rows)
      })
      .catch(() => {
        if (!cancelled) setItems([])
      })
    return () => {
      cancelled = true
    }
  }, [boardId])

  useRealtimeEvents((event) => {
    if (!boardId) return
    const payload = event.payload as {
      boardId?: number
      cardId?: number
      question?: BoardQuestion
    }
    if (payload.boardId !== boardId || !payload.question) return
    const q = payload.question
    if (event.type === 'QuestionAsked' || event.type === 'ReviewRequested') {
      setItems((prev) => [q, ...prev.filter((i) => i.id !== q.id)])
      const label = q.kind === 'review' ? 'review requested' : 'question asked'
      toast.show(`${q.asked_by || 'Agent'}: ${label} on "${q.card_title ?? `card #${q.card_id}`}"`, 'info')
    } else if (
      event.type === 'QuestionAnswered' ||
      event.type === 'ReviewResolved' ||
      event.type === 'QuestionDismissed'
    ) {
      setItems((prev) => prev.filter((i) => i.id !== q.id))
    }
  })

  const markAllSeen = useCallback(() => {
    if (!boardId) return
    const next = new Set(items.map((i) => i.id))
    setSeen(next)
    saveSeen(boardId, next)
  }, [boardId, items])

  const unreadCount = items.filter((i) => !seen.has(i.id)).length

  return { notifications: items, unreadCount, markAllSeen }
}
```

Note: realtime question events publish the bare `card_questions` row (no `card_title`); the toast falls back to `card #<id>` and the dropdown row should also fall back (`item.card_title ?? '#' + item.card_id`). Verify the actual export names in `web/src/realtime/useRealtime.ts` and `web/src/components/Toast.tsx` before wiring imports (`useToast` shape is `{ show, success, error }`).

- [ ] **Step 2: Typecheck**

Run: `npx tsc -b web`
Expected: clean.

- [ ] **Step 3: Commit**

```bash
git add web/src/realtime/useNotifications.ts
git commit -m "feat: add useNotifications hook"
```

---

### Task 4: `NotificationBell` component + TopNav wiring

**Files:**
- Create: `web/src/components/NotificationBell.tsx`
- Create: `web/src/components/notifications.css`
- Modify: `web/src/components/TopNav.tsx`

- [ ] **Step 1: Create the bell component**

Create `web/src/components/NotificationBell.tsx`:

```tsx
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useNotifications } from '../realtime/useNotifications'
import './notifications.css'

function timeAgo(iso: string): string {
  const then = new Date(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z').getTime()
  const mins = Math.max(0, Math.round((Date.now() - then) / 60000))
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.round(hours / 24)}d ago`
}

export function NotificationBell({ boardId }: { boardId: number | null }) {
  const { notifications, unreadCount, markAllSeen } = useNotifications(boardId)
  const [open, setOpen] = useState(false)
  const navigate = useNavigate()
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onClick)
    return () => document.removeEventListener('mousedown', onClick)
  }, [open])

  if (!boardId) return null

  const toggle = () => {
    setOpen((o) => {
      if (!o) markAllSeen()
      return !o
    })
  }

  return (
    <div className="notification-bell" ref={ref}>
      <button
        type="button"
        className="bell-button"
        onClick={toggle}
        title="Agent requests"
        aria-label={`Notifications: ${unreadCount} unread`}
      >
        🔔
        {unreadCount > 0 && <span className="bell-badge">{unreadCount}</span>}
      </button>
      {open && (
        <div className="bell-dropdown">
          {notifications.length === 0 ? (
            <div className="bell-empty">No pending requests</div>
          ) : (
            notifications.map((n) => (
              <button
                key={n.id}
                type="button"
                className="bell-item"
                onClick={() => {
                  setOpen(false)
                  navigate(`/board/${boardId}?card=${n.card_id}`)
                }}
              >
                <span className="bell-item-icon">{n.kind === 'review' ? '✋' : '❓'}</span>
                <span className="bell-item-body">
                  <span className="bell-item-title">
                    {n.card_title ?? `#${n.card_id}`} <span className="bell-item-id">#{n.card_id}</span>
                  </span>
                  <span className="bell-item-meta">
                    {n.asked_by || 'agent'} · {n.kind === 'review' ? 'review request' : 'question'} ·{' '}
                    {timeAgo(n.created_at)}
                  </span>
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  )
}
```

- [ ] **Step 2: Create styles**

Create `web/src/components/notifications.css` (use existing CSS-variable palette — check `web/src/index.css` for tokens like `--panel`, `--border`, `--text`, `--muted`, `--amber` and reuse them):

```css
.notification-bell {
  position: relative;
}

.bell-button {
  position: relative;
  background: none;
  border: none;
  cursor: pointer;
  font-size: 16px;
  padding: 4px 6px;
}

.bell-badge {
  position: absolute;
  top: -2px;
  right: -4px;
  background: var(--amber, #d97706);
  color: #fff;
  border-radius: 999px;
  font-size: 10px;
  line-height: 1;
  padding: 3px 5px;
  font-weight: 700;
}

.bell-dropdown {
  position: absolute;
  right: 0;
  top: calc(100% + 6px);
  width: 320px;
  max-height: 400px;
  overflow-y: auto;
  background: var(--panel, #fff);
  border: 1px solid var(--border, #ddd);
  border-radius: 8px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.15);
  z-index: 100;
}

.bell-empty {
  padding: 16px;
  text-align: center;
  color: var(--muted, #888);
  font-size: 13px;
}

.bell-item {
  display: flex;
  gap: 8px;
  width: 100%;
  text-align: left;
  background: none;
  border: none;
  border-bottom: 1px solid var(--border, #eee);
  padding: 10px 12px;
  cursor: pointer;
}

.bell-item:hover {
  background: rgba(0, 0, 0, 0.04);
}

.bell-item:last-child {
  border-bottom: none;
}

.bell-item-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.bell-item-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text, #222);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bell-item-id {
  color: var(--muted, #888);
  font-weight: 400;
}

.bell-item-meta {
  font-size: 11px;
  color: var(--muted, #888);
}
```

- [ ] **Step 3: Wire into TopNav**

In `web/src/components/TopNav.tsx`:
- Import: `import { NotificationBell } from './NotificationBell'`
- TopNav already derives the current board id from `location.pathname.match(/^\/board\/(\d+)/)` — reuse that value (convert to number or null).
- Render `<NotificationBell boardId={currentBoardId} />` immediately after `<span className="spacer" />`.

- [ ] **Step 4: Typecheck + build**

Run: `npx tsc -b web && npm run build --workspace=web`
Expected: clean build.

- [ ] **Step 5: Commit**

```bash
git add web/src/components/NotificationBell.tsx web/src/components/notifications.css web/src/components/TopNav.tsx
git commit -m "feat: add notification bell to top nav"
```

---

### Task 5: Open card from `?card=` URL param

**Files:**
- Modify: `web/src/components/BoardPage.tsx`

- [ ] **Step 1: Seed openCardId from search params**

In `web/src/components/BoardPage.tsx`:
- Add `useSearchParams` to the existing `react-router-dom` import.
- Below the existing `const [openCardId, setOpenCardId] = useState<number | null>(null)` add:

```tsx
const [searchParams, setSearchParams] = useSearchParams()

useEffect(() => {
  const cardParam = searchParams.get('card')
  if (cardParam) {
    const cardId = Number(cardParam)
    if (Number.isFinite(cardId)) setOpenCardId(cardId)
    setSearchParams({}, { replace: true })
  }
}, [searchParams, setSearchParams])
```

(The param is consumed once and cleared so closing the panel doesn't fight the URL.)

- [ ] **Step 2: Typecheck + build**

Run: `npx tsc -b web && npm run build --workspace=web`
Expected: clean.

- [ ] **Step 3: Commit**

```bash
git add web/src/components/BoardPage.tsx
git commit -m "feat: open card detail from card query param"
```

---

### Task 6: Docs + final validation

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Document notifications**

In `README.md`, in/near the Agent Questions section, add a short subsection:

```markdown
### Notifications

When an agent asks a question or requests a review, a bell in the top nav
shows an unread count for the current board. The dropdown lists open
requests (card, requesting agent, type, time); clicking one opens the card.
Items disappear automatically when the request is answered, resolved, or
dismissed. Unread state is stored locally in the browser. The list is served
by `GET /api/boards/:id/questions?status=open`.
```

- [ ] **Step 2: Full validation**

Run:
- `npm test --workspace=server` — expected: all pass.
- `npx tsc -b web` — expected: clean.
- `npx tsc --noEmit -p server` — expected: clean.
- `npm run build --workspace=web` — expected: builds.

- [ ] **Step 3: Commit**

```bash
git add README.md
git commit -m "docs: document agent request notifications"
```

- [ ] **Step 4: Card bookkeeping**

Add a progress note to card 16 and move it to Needs Review (or Done per user instruction).

---

## Working-tree caution

The working tree contains pre-existing uncommitted changes from cards 14/15
(`server/src/db.ts`, `server/src/mcp/tools.ts`, `server/src/realtime/events.ts`,
`server/src/routes/cards.ts`, `server/src/routes/questions.ts`,
`server/test/mcp.test.ts`, `README.md`, `web/src/api.ts`, `web/src/types.ts`,
`web/src/components/CardDetailPanel.tsx`, untracked worker-registration spec).
Several card-16 tasks touch the SAME files (`routes/questions.ts`, `api.ts`,
`types.ts`, `README.md`). When committing, stage selectively (use
`git add -p` or `git apply --cached` with a scoped patch) so only card-16
hunks land in card-16 commits. Never `git add -A`.
