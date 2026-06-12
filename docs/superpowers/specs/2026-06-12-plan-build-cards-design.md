# Plan/Build Cards — Phase 2 Design

Date: 2026-06-12
Status: Approved

## Goal

Introduce two card types — **Plan** (spec, source of truth) and **Build** (executable task) — with a conversion flow that spawns build cards from a plan, auto-populates them by inheritance, and maintains parent/child lineage with progress rollup. No architecture rewrite; the future Plan → Task → Run hierarchy must not be blocked (Runs are not implemented).

## Concepts

- **Plan card**: a spec. Never deleted or transformed by conversion. Has its own lifecycle (`plan_status`), lives in a dedicated Plan view, and shows rollup of its children.
- **Build card**: an executable task on the existing kanban. May have a `parent_card_id` pointing at a plan.
- **Convert**: spawn + auto-populate + lineage. A task-generation dialog lets the user add/remove/rename tasks before creation. Regeneration is supported without creating duplicates.

## Schema (SQLite, guarded ALTERs via existing PRAGMA pattern in `server/src/db.ts`)

```sql
ALTER TABLE cards ADD COLUMN card_type TEXT NOT NULL DEFAULT 'build'
  CHECK (card_type IN ('plan','build'));

ALTER TABLE cards ADD COLUMN plan_status TEXT DEFAULT NULL
  CHECK (plan_status IS NULL OR plan_status IN ('planning','review','approved','archived'));

ALTER TABLE cards ADD COLUMN parent_card_id INTEGER REFERENCES cards(id) ON DELETE SET NULL;
```

Notes:
- `plan_status` is NULL for build cards; set (default `'planning'`) only when `card_type = 'plan'`.
- `column_id` stays NOT NULL for plans (assigned the board's first column) but is ignored by the Plan view.
- No changes to the `columns` table; no separate board.

## Server API

- `cards.create` / `cards.update` accept `card_type`, `plan_status`, `parent_card_id`; card responses include them. Creating a plan sets `plan_status = 'planning'` if not provided. Setting `plan_status` on a build card is rejected (400).
- `GET /api/cards/:id` gains:
  - for plans: `children: { id, title, column_id, column_name, done }[]`
  - for builds: `parent: { id, title } | null`
- `POST /api/cards/:id/convert` — body `{ tasks: [{ title }] }`:
  - Validates target is a plan.
  - Creates build children in the board's first column, inheriting `repo`, `branch`, `context`, `constraints`, `priority`, and copying the plan's links.
  - **Idempotency**: a task is skipped if an existing child of the plan has the same title after trimming and case-folding (`lower(trim(title))`). Regeneration = call again; only new titles are added.
  - Returns the created cards.
- **Done rollup heuristic**: a child is `done` when its column is the board's last column (or named "Done") — same heuristic the app already uses.

## Web UI

### BoardPage
- `Plan | Build` view toggle.
- **Build view**: existing kanban, filtered to `card_type = 'build'`.
- **Plan view**: 4 fixed lanes from `plan_status` — Planning, Review, Approved, Archived. Drag between lanes updates `plan_status`. Plan cards never occupy build columns visually.
- Card creation: "New plan" action alongside the existing add-card (build) flow.

### Plan card front
- Child count + progress (e.g. `3/5`) with a progress bar.
- 🟢 **Ready To Close** badge when all children are done. The human decides closure; plans never auto-move.

### CardDetailPanel
- **Plans**: `plan_status` selector; **Generate Tasks** button opening the TaskGenDialog; children checklist with ✓/○ and click-to-navigate.
- **Builds**: parent plan breadcrumb link.

### TaskGenDialog
- Suggests tasks heuristically: parse bullet/numbered lines from the plan's `acceptance_criteria` and `goal`; fallback defaults (Backend/API, UI, Tests, Documentation).
- User can add, remove, and rename tasks before creation.
- Suggestions whose normalized title (trimmed, case-insensitive) matches an existing child are excluded.
- Designed with a `source` concept (Heuristic | Agent proposal | Manual) so MCP agent proposals can plug in later; no LLM dependency now.

## Inheritance (at conversion time, overridable later)

Children copy from the plan: `repo`, `branch`, `context`, `constraints`, `priority`, and all card links. Children are independent after creation.

## Testing

- Server tests: convert (inheritance, lineage, regeneration skips normalized-duplicate titles, rejects non-plan targets), children/parent in card detail, rollup `done` flag, plan_status validation (null for builds, transitions for plans).
- Existing 75 tests stay green.

## Out of scope

- Runs (future Plan → Task → Run).
- LLM-generated task proposals (dialog is designed to accept them later via MCP).
- Schema changes to `columns`; separate plan boards.
