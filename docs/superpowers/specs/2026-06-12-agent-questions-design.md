# Agent Questions Workflow — Design

**Date:** 2026-06-12
**Status:** Approved

## Purpose

When an agent working a card needs human input, it asks a question via MCP. The
question surfaces on the card in Synapse ("Needs Human Input" badge), the human
answers inside the card detail panel, and the agent retrieves the answer via MCP
and continues. Questions are first-class actionable blockers — not notes.

## Decisions (locked)

1. **Badge only, no column move.** An open question does NOT move the card to
   the Blocked column. The board card shows a "Needs Human Input" badge driven
   by `open_question_count`. The card stays in its current column.
2. **Free-text attribution.** `asked_by` and `answered_by` are optional strings.
   No user model. `ask_question` defaults `asked_by` to the card's assigned
   worker name when present.
3. **No `wait_for_answer` tool.** Agents poll `get_open_questions`.
4. **Intent-derived lifecycle.** PATCH with `{answer}` auto-transitions to
   `answered` and stamps `answered_at`. PATCH `{status:'dismissed'}` dismisses.
   PATCH `{status:'open'}` reopens and clears `answer`, `answered_at`,
   `answered_by`.
5. **Additive only.** No changes to existing notes/links behavior, no comments
   system, no server-side LLM.

## Data Model

New table in `server/src/db.ts` (inline `CREATE TABLE IF NOT EXISTS`, same
pattern as `card_links`):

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

## REST API

New `server/src/routes/questions.ts` (Hono sub-app modeled on `links.ts`,
mounted via `app.route('/api', questionsRoutes())`):

- `GET /api/cards/:id/questions` — all questions for the card, ordered by
  `created_at`. 404 if card missing.
- `POST /api/cards/:id/questions` — body `{question, context?, asked_by?}`
  (zod: question min 1). Creates status `open`. Returns 201 row. Publishes
  `QuestionAsked`.
- `PATCH /api/questions/:id` — intent-derived:
  - `{answer, answered_by?}` → status `answered`, `answered_at = now`,
    publishes `QuestionAnswered`.
  - `{status:'dismissed'}` → publishes `QuestionDismissed`.
  - `{status:'open'}` → reopen; clears `answer`, `answered_at`, `answered_by`.
  - Always bumps `updated_at`. 404 if question missing, 400 on invalid body.

Card payload changes (additive):

- `GET /api/boards/:id/cards` — each card gains `open_question_count`
  (correlated subquery on `card_questions` where `status = 'open'`).
- `GET /api/cards/:id` — detail response gains `questions: [...]` array.

## MCP Tools

In `server/src/mcp/tools.ts`:

- `ask_question(card_id, question, context?, asked_by?)` — creates open
  question; `asked_by` defaults to card's worker name if assigned; publishes
  `QuestionAsked`; returns the question row.
- `get_questions(card_id)` — returns `{open: [], answered: [], dismissed: []}`.
- `get_open_questions(card_id)` — returns only open questions.

New event types appended to `EVENT_TYPES` in `server/src/realtime/events.ts`:
`QuestionAsked`, `QuestionAnswered`, `QuestionDismissed`. Payload shape:
`{ boardId, cardId, question }`.

## UI

- `web/src/types.ts` — `CardQuestion` type; `Card.open_question_count?`;
  card detail `questions?: CardQuestion[]`.
- `web/src/api.ts` — `api.questions.list(cardId)`, `.create(cardId, body)`,
  `.update(id, body)`.
- `web/src/components/CardItem.tsx` — amber badge (`❓ N`, tooltip "Needs Human
  Input") when `open_question_count > 0`; hidden when 0.
- `web/src/components/CardDetailPanel.tsx` — new "Agent Questions (N)" section
  above Links & Notes. Per question: question text, context, status chip,
  asked_by + created_at. Open: answer textarea + Answer/Dismiss buttons.
  Answered: stored answer + answered_by + Reopen button. Dismissed: Reopen.

## Tests

Server vitest only (web has no test runner; verified via
`npm run build --workspace=web`):

- MCP: `ask_question` creates open question (asked_by defaults to worker name);
  `get_questions` buckets by status; `get_open_questions` returns only open.
- REST: create question; answer via PATCH sets status/answered_at; dismiss;
  reopen clears answer fields; invalid body 400; missing card/question 404.
- Board surface: `open_question_count` present and correct in
  `GET /boards/:id/cards`; answered/dismissed excluded from count.
- Card detail includes `questions` array.

## Success Criteria

- Agent asks a question via MCP; human sees it on the card immediately
  (realtime event + badge).
- Human answers in Synapse; answer persists.
- Agent reads the answer via `get_questions`/`get_open_questions`.
- Badge disappears once no questions remain open.
- Existing notes/links behavior unchanged.
