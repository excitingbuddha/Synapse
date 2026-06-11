# Phase 3 Design — Agent Workbench ↔ OpenCode MCP Integration

Status: **Proposed (not approved, not implemented)**
Date: 2026-06-11
Builds on: Phase 1 (board) + Phase 2 (export-to-file, commit `8cfa6cf`)

## Goal

Let OpenCode read tasks from Agent Workbench and update task progress/status while
working — without removing the existing export-to-file flow. MCP **complements**
export; it does not replace it yet.

---

## 1. OpenCode MCP support findings

Installed version: **opencode 1.17.3** (`~/.opencode/bin/opencode`). MCP is fully supported.

- OpenCode is an **MCP client**. MCP tools are auto-exposed to the LLM alongside
  built-in tools. (`opencode.ai/docs/mcp-servers`)
- Two server transports supported:
  - **local** — `type: "local"`, started via `command: [...]` (stdio transport),
    optional `environment`, `enabled`, `timeout` (default 5000ms).
  - **remote** — `type: "remote"`, `url`, optional `headers`, `oauth`, `timeout`.
    Supports OAuth (RFC 7591 dynamic client registration), `oauth: false` to disable.
- Config lives in `opencode.json`/`opencode.jsonc` under the `mcp` key. Tools can be
  enabled/disabled globally or per-agent via the `tools` glob map
  (e.g. `"agentworkbench_*": false`). Tool names are prefixed with the server name.
- Management CLI: `opencode mcp list`, `opencode mcp auth <name>`, `opencode mcp logout`,
  `opencode mcp debug <name>`.
- Caveat from docs: every MCP tool adds to context. Keep the tool set small and lean.

**Implication:** A localhost HTTP MCP server (`type: "remote"`, `url: http://127.0.0.1:<port>/mcp`)
is the cleanest fit for a long-running board backend. A `local` stdio command is also
viable but would spawn a fresh process per OpenCode session and not share the running
board's SQLite connection cleanly. We recommend **remote/HTTP against the existing backend**.

---

## 2. How MCP servers are configured in OpenCode

Users add this to their `opencode.json` (project or `~/.config/opencode/`):

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "agentworkbench": {
      "type": "remote",
      "url": "http://127.0.0.1:3001/mcp",
      "enabled": true
    }
  }
}
```

No auth for the localhost MVP (see §6). The README will document this snippet.

---

## 3. Should Agent Workbench expose an MCP server?

**Yes.** It is the natural producer of task data. Exposing read + controlled-write MCP
tools lets OpenCode pull a card's full prompt/context and push status/notes/links back,
closing the loop that export-to-file leaves open (today the file is one-way).

---

## 4 & 6. Recommended architecture

**Run the MCP server inside the existing Hono backend, as a separate mounted endpoint.**

Rationale:
- Reuses the single `better-sqlite3` connection and all existing query logic
  (`renderPrompt`, link insertion, card updates) — no IPC, no second DB handle, no WAL
  contention between processes.
- One process to run (`npm run dev`), one lifecycle, local-first.
- `@hono/mcp` (v0.3.0, "MCP Middleware for Hono") + `@modelcontextprotocol/sdk` (v1.29.0)
  let us serve MCP over Streamable HTTP at `/mcp` on the same port (3001) the REST API
  already uses.

Layout (all under `server/src/`):

```
server/src/
  mcp/
    server.ts      # buildMcpServer(db): McpServer with all tools registered
    tools.ts       # tool definitions + zod input schemas + handlers
  app.ts           # mount: app.all('/mcp', mcpHandler) using StreamableHTTPTransport
```

`app.ts` change: add `app.all('/mcp', ...)` that bridges Hono's request to the MCP
transport, passing the same `db` from `c.get('db')`. REST routes under `/api` are
untouched. Export-to-file (`/api/cards/:id/export/opencode`) stays as-is.

Dependencies to add to `server/package.json`: `@hono/mcp`, `@modelcontextprotocol/sdk`.

---

## 4. Tool list and schemas

All tools registered with the MCP SDK using zod input schemas. Names below are the raw
names; OpenCode exposes them prefixed (`agentworkbench_list_boards`, etc.). Outputs are
JSON returned as MCP text content. Keep the set lean (context cost).

### Read tools

**`list_boards`** — input: `{}`. Output: `[{ id, name }]`.

**`list_cards`** — input:
```ts
{ board_id: number, column?: string, worker_id?: number, status?: string }
```
`column` matches column name (case-insensitive). Output:
`[{ id, title, column, priority, worker_id, repo, branch, prompt_status }]`.

**`get_card`** — input: `{ card_id: number }`. Output: full card incl. all text fields,
column name, worker summary, links array. Returns MCP error if not found.

**`get_card_prompt`** — input: `{ card_id: number }`. Output:
`{ rendered, status }` where status ∈ `live|frozen|stale` (reuses `renderPrompt` +
the existing freeze/hash logic from `routes/prompt.ts`). This is the canonical prompt
for an agent to execute.

**`get_opencode_task`** — input: `{ card_id: number }`. Output:
`{ path, exists, content? }` — finds the `type='opencode-task'` link for the card,
checks the file on disk, optionally returns its content. Bridges to the Phase 2 export
artifact. Returns `{ exists: false }` if the card was never exported.

### Write tools (controlled mutations)

**`claim_card`** — input: `{ card_id: number, worker_id: number }`. Sets `worker_id`,
optionally moves card to the "In Progress" column if currently in Backlog/Ready.
Idempotent; returns the updated card. Guards against claiming a card already claimed by
a different active worker unless `force: true` (optional). Records an activity note.

**`update_card_status`** — input: `{ card_id: number, column: string }`. Moves card to
the named column (must exist on the board). Output: updated card. This is the primary
"progress" signal.

**`mark_card_blocked`** — input: `{ card_id: number, reason: string }`. Convenience over
`update_card_status` → "Blocked" column + appends the reason as a note.

**`mark_card_done`** — input: `{ card_id: number, summary?: string }`. Moves to "Done"
column + appends optional summary note.

**`add_card_note`** — input: `{ card_id: number, note: string }`. Appends a timestamped
activity entry (see §7 for storage).

**`add_card_link`** — input: `{ card_id: number, label: string, url: string, type?: string }`.
Inserts a `card_links` row (e.g. PR URL, artifact). Mirrors existing `routes/links.ts`
insert (position = MAX+1). `type` defaults to null; agents typically pass `pr` or `artifact`.

Total: **11 tools** as requested. All write tools return the updated card/link so the
agent gets confirmation in one round-trip.

---

## 5 & 7. Data flow

```
OpenCode (MCP client)  ──HTTP /mcp──▶  Hono backend  ──▶  SQLite (same DB as board UI)
        ▲                                                        │
        │  list_cards / get_card_prompt / claim_card             │
        │  update_card_status / add_card_note ...                ▼
        └──────────── board web UI reads same tables (polling/refetch) ────────────
```

Typical loop:
1. OpenCode calls `list_cards(board_id, column: "Ready")` → picks a card.
2. `claim_card(card_id, worker_id)` → card moves to In Progress, worker assigned.
3. `get_card_prompt(card_id)` → gets the frozen/live prompt to execute.
4. Agent works; calls `add_card_note` for progress, `add_card_link` for the PR.
5. `mark_card_done(card_id, summary)` or `mark_card_blocked(card_id, reason)`.

Updates flow into the **same SQLite tables** the web UI already reads. The board surfaces
changes on its next reload/refetch (existing `reload()` in `CardDetailPanel`/`BoardPage`).
No new sync mechanism needed for MVP.

### Activity notes storage

Notes have no home in the current schema. Two options — recommend **A** for MVP:

- **(A, recommended)** Reuse `card_links` with `type='note'`: `label=timestamp`,
  `url=note text`. Zero migration, surfaces in the existing links UI. Slight semantic
  abuse but fast and reversible.
- **(B)** New `card_notes` table (`id, card_id, author, body, created_at`) via a
  golden-rule migration. Cleaner; defer to a later phase if notes become first-class.

Decision needed at approval time (see open questions).

---

## 6. Security considerations

- **Local-first, no cloud.** Server binds `127.0.0.1` only (already the case for the
  REST API). MCP endpoint inherits the same bind.
- **No auth for localhost MVP**, but designed for later: the `/mcp` handler will read an
  optional `AGENT_OPS_MCP_TOKEN` env var; when set, require `Authorization: Bearer <token>`
  (OpenCode `headers` config supports this). When unset (MVP default), allow all local
  requests. This keeps the auth seam in place without building it now.
- **Write-tool guards:** validate `card_id`/`board_id` existence, validate target column
  exists on the board, reject path traversal in `get_opencode_task` (reuse Phase 2
  `resolve` + prefix check). Claims are guarded against silent reassignment.
- **No process spawning / no terminal automation** in this phase — explicitly out of
  scope. Schema already supports a future Launch button (`worker.agent_type='opencode'`,
  `worker.default_working_dir`).
- **Context budget:** keep tool count at 11 and outputs compact (docs warn MCP tools
  inflate context). `get_opencode_task` returns content only when small.

---

## 8. Implementation plan (for the approved phase)

Per-task workflow: implementer subagent → independent spec-review subagent → commit.

1. **Deps + MCP scaffolding** — add `@hono/mcp` + `@modelcontextprotocol/sdk`;
   `server/src/mcp/server.ts` `buildMcpServer(db)`; mount `app.all('/mcp', ...)` in
   `app.ts`. Smoke test: server starts, `/mcp` responds to MCP initialize.
2. **Read tools** — `list_boards`, `list_cards`, `get_card`, `get_card_prompt`,
   `get_opencode_task`. Reuse `renderPrompt` and freeze/hash logic.
3. **Write tools** — `claim_card`, `update_card_status`, `add_card_note`, `add_card_link`,
   `mark_card_blocked`, `mark_card_done`. Implement notes per approved option A/B.
4. **Optional auth seam** — `AGENT_OPS_MCP_TOKEN` bearer check in the `/mcp` handler.
5. **Docs** — README "## MCP integration" section with the `opencode.json` snippet,
   tool list, and the loop in §5. Note auth env var.

No changes to the web package or the export-to-file flow.

## Tests needed (server, Vitest, mirror `export.test.ts` style: `:memory:` db,
`createApp(db)`, `app.request`)

- MCP handshake: `/mcp` initialize returns server info and lists 11 tools.
- `list_boards` / `list_cards` filters (column, worker_id) return expected rows.
- `get_card` returns full card + links; unknown id → MCP error.
- `get_card_prompt`: live vs frozen vs stale status (seed frozen + mismatched hash).
- `get_opencode_task`: exported card returns path+exists+content; never-exported → exists:false;
  traversal-safe.
- `claim_card`: assigns worker, moves to In Progress, idempotent, blocks reassignment
  without force.
- `update_card_status`: moves to existing column; unknown column → error.
- `mark_card_blocked` / `mark_card_done`: column move + note appended.
- `add_card_note` / `add_card_link`: row inserted with correct type/position.
- Auth seam: with `AGENT_OPS_MCP_TOKEN` set, missing/wrong bearer → 401; correct → ok;
  unset → ok.

---

## Open questions for approval

1. **Notes storage:** Option A (reuse `card_links type='note'`, no migration) vs
   Option B (new `card_notes` table). Recommend A for MVP.
2. **Transport:** remote/HTTP on the existing backend (recommended) vs local stdio command.
3. **`claim_card` auto-move:** should claiming auto-move Backlog/Ready → In Progress, or
   only assign the worker? Recommend auto-move.
4. Confirm 11-tool set is final, or trim for context budget.
