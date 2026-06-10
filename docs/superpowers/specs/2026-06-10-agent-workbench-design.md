# Agent Workbench — Design

Date: 2026-06-10
Status: Approved

## Overview

A local-first, Trello-like board for managing AI coding agent tasks. Create cards for work items, assign them to a roster of workers (agent profiles), generate copy-ready agent prompts from card fields, and track tasks through customizable columns.

Workers are labels + metadata baked into generated prompts. No live agent integration in MVP.

## Stack

- **Frontend:** React + TypeScript + Vite
- **Backend:** Hono on Node (TypeScript)
- **DB:** SQLite via better-sqlite3 — no ORM, plain SQL
- **Drag & drop:** dnd-kit
- **Dev:** single `npm run dev` runs both (npm workspaces)
- Local-only: server binds 127.0.0.1, no auth
- DB path configurable via env var, default `./data/agent-ops.db` (gitignored)

## Repo layout

```
agent-ops/
├── server/          # Hono API + better-sqlite3
│   ├── src/db.ts    # schema bootstrap (CREATE TABLE IF NOT EXISTS)
│   ├── src/routes/  # boards, columns, cards, workers, links, prompt
│   └── src/index.ts
├── web/             # Vite + React SPA
│   └── src/
│       ├── api.ts   # typed fetch client
│       └── components/  # Board, Column, Card, CardDetail, WorkerSettings…
└── package.json     # workspace root
```

## Data model

```
boards
  id, name, prompt_template (TEXT), created_at, updated_at

columns
  id, board_id (FK), name, position (INTEGER), created_at
  -- new board seeds: Backlog, Ready, In Progress, Needs Review, Blocked, Done

cards
  id, board_id (FK), column_id (FK), position (INTEGER)
  title, repo, branch, goal, context, acceptance_criteria,
  constraints, expected_output, do_not_do,
  priority (low|med|high|urgent),
  worker_id (FK, nullable),
  pr_url, pr_status (nullable, future), pr_number (nullable, future),
  prompt_frozen (TEXT, nullable),       -- frozen snapshot
  prompt_frozen_hash (TEXT, nullable),  -- hash of card+template at freeze
  created_at, updated_at

card_links
  id, card_id (FK), label, url, type (nullable), position

workers   -- global roster, not per-board
  id, name, agent_type, model, environment,
  default_working_dir, notes, active (BOOLEAN),
  created_at, updated_at
```

Notes:
- `prompt_frozen` null = Live. Non-null = Frozen. Frozen + current hash ≠ stored hash = Stale (out-of-date).
- `updated_at` on cards drives "last update" display.
- Deleting a column that still has cards is blocked with a 409.
- Multiple boards; each board owns its columns and prompt template.

## Prompt lifecycle

1. **Live preview** — always rendered from current card fields + board template.
2. **Freeze & Edit** — stores editable snapshot in `prompt_frozen` + content hash.
3. Manual edits update the frozen text only.
4. **Stale detection** — card or template changed since freeze (hash mismatch); UI shows Live / Frozen / Stale badge.
5. Regenerate-from-template overwrites frozen (requires confirmation / `?force=true`).
6. Copy button prefers frozen text when present.

Default template: structured Markdown, editable per board, with `{{field}}` placeholders. Sections: title, repo, branch, goal, context, acceptance criteria, constraints, worker/agent profile, expected output, do-not-do. Empty fields render as "_(none)_" or are omitted.

## API surface

REST-ish JSON under `/api`:

```
Boards     GET/POST /boards · GET/PATCH/DELETE /boards/:id
Columns    POST /boards/:id/columns · PATCH/DELETE /columns/:id   (PATCH: rename, position)
Cards      GET /boards/:id/cards · POST /boards/:id/cards
           GET/PATCH/DELETE /cards/:id
           POST /cards/:id/move        { columnId, position }
Prompt     GET  /cards/:id/prompt      → { rendered, status: live|frozen|stale }
           POST /cards/:id/prompt/freeze    (overwrite needs ?force=true)
           PATCH /cards/:id/prompt          { promptFrozen }
           DELETE /cards/:id/prompt         (unfreeze → back to live)
Links      POST /cards/:id/links · PATCH/DELETE /links/:id
Workers    GET/POST /workers · PATCH/DELETE /workers/:id
```

- Template rendering is server-side (single source of truth).
- `GET /boards/:id/cards` returns cards grouped/ordered — one fetch per board view.
- Integer `position` column; reorder logic kept simple (renumber on move).

## UI

- **Board page** (`/board/:id`): column lanes; drag cards within/between columns; drag column headers to reorder. Card face: title, repo, priority badge, worker chip, prompt-status dot.
- **Card detail:** slide-over panel — all fields, links list, prompt section with Live/Frozen/Stale badge and Generate Preview / Freeze / Regenerate / Copy buttons.
- **Board switcher** + New Board in top nav.
- **Settings:** global Workers roster; per-board template editor (textarea + placeholder docs).
- Plain CSS, clean and light. No component library.

## Error handling & testing

- Server: zod validation; 400/404/409 JSON errors; column-delete-with-cards → 409.
- Web: optimistic drag updates, revert on API failure.
- Tests: Vitest against in-memory SQLite covering move/reorder, prompt freeze/staleness, column delete guard. UI tested manually in MVP.

## Out of scope (MVP)

- Live agent integration / dispatch
- GitHub API integration (pr_status, pr_number reserved for later)
- Auth, multi-user, remote access
- Card history/audit log
