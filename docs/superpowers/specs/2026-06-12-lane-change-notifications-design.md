# Lane-Change Notifications — Design

## Problem

Humans supervising agents on a Synapse board cannot easily tell when a card moves
between lanes (e.g. an agent moving a card to "Needs Review" or "Done"). Today the
only "notifications" are derived from open questions/reviews on the `card_questions`
table. There is no signal for lane movement, so humans must watch the board manually.

## Goal

Generate a user-visible notification whenever a card actually changes lane (column),
regardless of whether the move came through the REST API or an MCP tool. Notifications
appear in realtime, are persisted, can be marked read, and deep-link to the card.

## Non-Goals

- Notifying on same-lane reordering (position-only changes).
- Notifying on non-move card edits (title, priority, links, notes).
- Per-user notification preferences or delivery channels (email, etc.).

## Acceptance Criteria

- A notification is created whenever a card's `column_id` changes.
- Each notification records: card title, card id, previous lane, new lane, actor
  (if available), and timestamp.
- Clicking a notification opens the card.
- Notifications appear in realtime without a page refresh.
- No duplicate notification for a single move.
- Notifications can be marked read.
- Both REST moves and MCP moves notify.
- Same-lane reorder does NOT notify.
- Documentation states which lane changes notify.

## Data Model

New `notifications` table in `server/src/db.ts` (inside the existing
`CREATE TABLE IF NOT EXISTS` block):

```sql
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'lane_change',
  from_column_id INTEGER,
  from_column TEXT,
  to_column_id INTEGER,
  to_column TEXT,
  actor TEXT,
  read_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
```

Column names are denormalized as text (`from_column`, `to_column`) so notification
history survives column renames and deletes. `from_column_id` / `to_column_id` are
kept for reference but are nullable and not relied on for display.

## Server-Side Generation (Central)

A single helper module `server/src/notifications.ts`:

```ts
createLaneChangeNotification(db, {
  card,            // full card row (has id, board_id, title)
  fromColumnId,    // previous column_id
  toColumnId,      // new column_id
  actor,           // string | null  ("user", worker name, or "agent")
})
```

Behavior:

1. **No-op if `fromColumnId === toColumnId`** — reorder-only, never notifies.
2. Resolve `from_column` / `to_column` names from the `columns` table (best-effort;
   null name if a column was deleted).
3. **Dedup guard:** skip insert if an identical notification (same `card_id`,
   `from_column_id`, `to_column_id`) was created within the last 3 seconds. This
   protects against double-publishes from a single logical move.
4. Insert the row, re-select it, then `publish('NotificationCreated', notification)`.

`NotificationCreated` is added to `EVENT_TYPES` in `server/src/realtime/events.ts`.

### Call Sites

Every path that changes `column_id` calls the helper after the DB write succeeds:

- REST `POST /api/cards/:id/move` (`server/src/routes/cards.ts`) — actor `"user"`.
- MCP `update_card_status` — actor = worker name if resolvable, else `"agent"`.
- MCP `claim_card` (auto-move Backlog/Ready → In Progress) — actor = worker name.
- MCP `mark_card_blocked` (→ Blocked) — actor = worker name / `"agent"`.
- MCP `mark_card_done` (→ Done) — actor = worker name / `"agent"`.

The existing event publishes (`CardMoved`, `CardClaimed`, `CardBlocked`,
`CardCompleted`) are left untouched for backward compatibility; the notification is
generated alongside them. No MCP tool is added or removed, so the exact tool-count
assertion in `mcp.test.ts` is unaffected.

## REST API

New `server/src/routes/notifications.ts`, mounted in `app.ts`:

- `GET /api/boards/:id/notifications?unread=1`
  → notifications for the board, newest first, joined with `cards.title AS card_title`.
  `unread=1` filters to `read_at IS NULL`.
- `POST /api/notifications/:id/read` → set `read_at = datetime('now')`, return the row.
- `POST /api/boards/:id/notifications/read-all` → mark all unread on the board as read.

## Web UI

Extend the existing notification surface into a **unified feed**:

- `web/src/api.ts` gains `api.notifications.listForBoard(boardId)`,
  `api.notifications.markRead(id)`, `api.notifications.markAllRead(boardId)`.
- `web/src/types.ts` gains a `Notification` type and a `FeedItem` union
  (`BoardQuestion | Notification`) distinguished by a discriminator.
- `web/src/realtime/useNotifications.ts` is extended to:
  - Fetch lane-change notifications on mount alongside open questions.
  - Handle the `NotificationCreated` realtime event (currently it filters on
    `payload.question` and would drop these).
  - Show a toast on arrival: `Card "<title>" moved <from> → <to> by <actor>`.
- `web/src/components/NotificationBell.tsx` renders both item kinds; lane-change items
  show the from→to text and timestamp. Unread count is server-driven for lane items
  (existing localStorage `seen` set continues to drive question/review read state).
- Clicking a lane-change item deep-links via the existing `?card=` pattern
  (`/board/:id?card=<cardId>`, consumed in `BoardPage.tsx`) and calls
  `api.notifications.markRead(id)`.

## Testing

New `server/test/laneNotifications.test.ts` (vitest, in-memory DB,
`createApp(db)` + `app.request`):

- Notification created on REST move across lanes.
- Notification created on each MCP path: `update_card_status`, `claim_card`,
  `mark_card_blocked`, `mark_card_done`.
- NO notification on same-lane reorder (REST move to same column, new position).
- Dedup: two rapid identical moves yield one notification.
- `GET .../notifications` returns rows with `card_title`; `?unread=1` filters.
- `POST /notifications/:id/read` and `read-all` set `read_at`.
- Realtime: `NotificationCreated` emitted (hub listener pattern, as in
  `realtime.test.ts`).

Web validates via `tsc -b && vite build` (no web test runner).

## Documentation

README gains a "Lane-change notifications" subsection: any cross-lane move — via REST
`/cards/:id/move` or via MCP (`update_card_status`, `claim_card`, `mark_card_blocked`,
`mark_card_done`) — produces a notification. Same-lane reorders never notify. Other
card edits never notify.

## Backward Compatibility

- Additive table and routes; no existing schema or endpoint changes.
- Existing `CardMoved` / `CardClaimed` / `CardBlocked` / `CardCompleted` events
  unchanged.
- No MCP tool added/removed.
