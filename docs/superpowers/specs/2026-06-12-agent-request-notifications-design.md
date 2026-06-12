# Agent Request Notifications — Design

Date: 2026-06-12
Card: 16 — "Notify users when agents ask questions or request reviews"
Board: 1 (Synapse)

## Goal

Notify users immediately when an agent creates a question or review request
that requires human action, so users no longer have to manually inspect cards
to discover pending requests.

## Background

Agents already create questions and review requests via MCP tools
(`ask_question`, `request_review`) and REST routes. These persist as rows in the
single `card_questions` table:

- `kind = 'question'` → Agent Question
- `kind = 'review'` → Review / Approval / Change Request (the `resolution`
  column distinguishes `approved` / `rejected` / `changes_requested` on resolve)

Realtime websocket events are already published on every state change:

- Create: `QuestionAsked`, `ReviewRequested`
- Resolve / close: `QuestionAnswered`, `ReviewResolved`, `QuestionDismissed`

Each event payload is `{ boardId, cardId, question: <row> }`.

There is **no** existing notification infrastructure in the repo. The UI already
surfaces per-card badges (✋ review count, ❓ question count) on `CardItem`, and
has a `useToast()` system and a websocket realtime layer.

## Approach

Derive notifications from open `card_questions` rows. No new table, no schema
migration. This makes dedupe and "resolved requests disappear" automatic, and
keeps notification generation server-side (the data is server-owned; the client
only reads it).

Scope: **current board only**. The bell lives in `TopNav`, which is already
single-board context, and realtime events carry `boardId`.

Read/unread: tracked **client-side** in `localStorage` as a per-board "seen" set
of request ids. Unread = open items not yet seen. Opening the bell dropdown
marks all currently-listed items seen. Resolved items drop off automatically and
are pruned from the seen set.

### Alternatives considered

- **New `notifications` table** with persisted read state. More robust across
  browsers, but adds schema, dedupe logic, and resolution-sync code for little
  gain at current scale. Rejected (YAGNI).
- **Toasts only / bell only.** Toasts alone lose the persistent review list;
  bell alone loses immediacy. Chosen: bell + toast together.
- **Global (all-boards) scope.** More useful for multi-board users but needs a
  cross-board endpoint and board labels per item. Rejected for now; the derived
  model can be extended later.

## Server

One new read-only endpoint in `server/src/routes/questions.ts`:

```
GET /api/boards/:id/questions?status=open
```

- Returns open `card_questions` rows for cards on the board, joined to `cards`
  to include the card title.
- Response shape: array of `{ ...question, card_title }` (question row already
  contains `id, card_id, kind, question, status, asked_by, created_at`, etc.).
- `status` query param: defaults to `open`; only `open` is required for this
  feature. Board existence validated (404 on unknown board), matching existing
  route conventions.
- No changes to any write path. Creation/resolution events already publish.

## Web

### `useNotifications(boardId)` hook (`web/src/realtime/` or `web/src/`)

- On mount / board change: `GET /api/boards/:id/questions?status=open`, seed the
  list.
- Subscribe via `useRealtimeEvents`:
  - `QuestionAsked` / `ReviewRequested` whose `payload.boardId === boardId`:
    upsert the item by `question.id`, and fire a toast via `useToast()`.
  - `QuestionAnswered` / `ReviewResolved` / `QuestionDismissed`: remove the item
    by `question.id`.
  - Events for other boards are ignored.
- Maintains a per-board seen set in `localStorage`
  (`synapse.notifications.seen.<boardId>`). Exposes `unreadCount`,
  `notifications`, and `markAllSeen()`. localStorage failures degrade
  gracefully to "all unread".

### `NotificationBell` component (`web/src/components/`)

- Rendered in `TopNav` at the existing `<span className="spacer" />` location.
- Bell icon with an unread-count badge (hidden when zero).
- Click toggles a dropdown listing notifications, newest first. Each row shows:
  - request-type icon (❓ question, ✋ review)
  - card title + `#<card_id>`
  - requesting agent (`asked_by`)
  - relative timestamp (`created_at`)
- Opening the dropdown calls `markAllSeen()`.
- Clicking a row navigates to the card on the current board (open the card
  detail using the existing card-open pattern) and closes the dropdown.
- Empty state: "No pending requests".

## Data flow

```
agent → MCP/REST → card_questions row → publish(QuestionAsked|ReviewRequested)
                                              │
                        websocket broadcast ──┘
                                              │
   web useNotifications: upsert item + toast; bell badge increments
   user opens bell → markAllSeen → badge clears
   user clicks item → navigate to card
   agent/user resolves → publish(QuestionAnswered|ReviewResolved|QuestionDismissed)
                       → web removes item → badge/list update
```

## Error handling

- Unknown board id on the endpoint → 404.
- Realtime events for other boards → ignored by the hook.
- localStorage read/write failure → treat all open items as unread (no crash).
- Initial fetch failure → empty list; realtime still populates on next event.

## Testing

- Server: vitest for `GET /api/boards/:id/questions?status=open` — open-only
  filter, `card_title` join present, board scoping (no cross-board rows),
  404 for unknown board.
- Web: `tsc` typecheck + `npm run build --workspace=web`.
- Manual: existing question/review create + resolve flows still work; badges
  unaffected.

## Out of scope / non-goals

- No persisted server-side read state, no `notifications` table.
- No cross-board (global) aggregation.
- No email / push / external delivery.
- No changes to existing question/review creation or resolution logic.
```

## Backward compatibility

Purely additive: one new read-only GET endpoint and new web components. No
schema, no changes to existing routes, events, MCP tools, or card badges.
