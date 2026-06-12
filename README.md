# Synapse

**The communication layer for autonomous AI agents.**

Synapse is a local-first, Trello-like board for orchestrating AI coding-agent
work. Create cards, assign workers (agent profiles), generate copy-ready
prompts, export tasks to OpenCode, and let agents read tasks and report progress
back to the board over the Model Context Protocol (MCP) — all running on your
machine with no external services. Agents can also ask blocking questions when
they need a human decision, and you answer them right from the card.

## Architecture

Synapse is a single npm-workspaces monorepo with two parts:

- **`server/`** — a [Hono](https://hono.dev) API backed by a local SQLite
  database (`better-sqlite3`). Exposes REST, a WebSocket endpoint for realtime
  updates, and an MCP server so agents can interact with the board directly.
- **`web/`** — a React + Vite single-page app (drag-and-drop via `dnd-kit`) that
  talks to the API and subscribes to realtime events.

Everything is local-first: the API binds to `127.0.0.1`, state lives in a single
SQLite file, and realtime fan-out is in-memory (no broker required).

## Stack

React + Vite + dnd-kit · Hono · better-sqlite3 · Vitest · TypeScript

## Prerequisites

- Node.js 20+ and npm 10+

## Setup

```sh
npm install
```

This installs dependencies for both workspaces.

## Run

```sh
npm run dev
```

- Web UI: http://localhost:5173
- API: http://127.0.0.1:3001 (local only)
- DB: `./data/synapse.db` (created automatically on first run)

## Test

```sh
npm test
```

Runs the server test suite (Vitest).

## Build

```sh
npm run build --workspace=web
```

Type-checks and builds the production web bundle into `web/dist/`.

## Configuration

All configuration is optional. Synapse works out of the box with sensible
defaults. Each variable supports a backward-compatible `AGENT_OPS_*` fallback.

| Variable              | Default              | Description                                            |
| --------------------- | -------------------- | ------------------------------------------------------ |
| `SYNAPSE_DB`          | `./data/synapse.db`  | Path to the SQLite database file.                      |
| `SYNAPSE_TASKS_DIR`   | `./opencode-tasks`   | Output folder for exported OpenCode task files.        |
| `SYNAPSE_MCP_TOKEN`   | _(unset)_            | If set, the `/mcp` endpoint requires a bearer token.   |

Fallbacks: `AGENT_OPS_DB`, `AGENT_OPS_TASKS_DIR`, and `AGENT_OPS_MCP_TOKEN` are
still honored if the `SYNAPSE_*` equivalents are unset.

### Resetting the database

State is a single SQLite file. To start fresh:

```sh
rm ./data/synapse.db*
```

(The `*` also removes the `-wal` / `-shm` companion files.)

## Export to OpenCode

From a card's detail panel, click **Export to OpenCode** in the prompt section.
It writes a markdown task file (card title, repo/branch/worker, context,
acceptance criteria, constraints, links, and the frozen-or-live prompt) to:

    ./opencode-tasks/<card-id>-<slug>.md

Override the output folder with `SYNAPSE_TASKS_DIR`. The exported path is added
back to the card as an `opencode-task` artifact link, and a copyable command is
shown:

    cd <repo-working-dir>
    opencode

Run that in the target repo, then paste/use the generated task file with your
agent. Re-exporting overwrites the prior file (after confirmation) and replaces
the artifact link.

## MCP integration

The backend exposes a [Model Context Protocol](https://opencode.ai/docs/mcp-servers)
server at `http://127.0.0.1:3001/mcp`, letting OpenCode read tasks and update
progress directly on the board (complementing the export-to-file flow above).

Add this to your `opencode.json` (project or `~/.config/opencode/`):

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "synapse": {
      "type": "remote",
      "url": "http://127.0.0.1:3001/mcp",
      "enabled": true
    }
  }
}
```

Tools are exposed prefixed with the server name (e.g. `synapse_list_cards`):

- **Read:** `list_boards`, `list_cards`, `get_card`, `get_card_prompt`, `get_opencode_task`,
  `get_questions`, `get_open_questions`
- **Write:** `claim_card`, `update_card_status`, `add_card_note`, `add_card_link`,
  `mark_card_blocked`, `mark_card_done`, `ask_question`

Typical loop: `list_cards` (e.g. `column: "Ready"`) → `claim_card` (auto-moves
Backlog/Ready cards to In Progress) → `get_card_prompt` → work → `add_card_note` /
`add_card_link` for progress and the PR → `mark_card_done` or `mark_card_blocked`.
Updates land in the same SQLite DB the web UI reads, so the board reflects them on
its next refresh.

### Agent questions

When an agent hits a decision it can't make alone, it calls `ask_question` to
post a blocking question on the card (optionally with `context` and `asked_by`,
which defaults to the assigned worker). The card shows a **Needs Human Input**
badge on the board, and the question appears in the card's detail panel under
**Agent Questions**.

You answer (or dismiss) the question right there; answers can carry your name.
Agents poll `get_open_questions` to wait for a reply and read it back via
`get_questions` — no human chat required. A question's lifecycle is
intent-derived: providing an answer marks it answered, dismissing closes it
without an answer, and reopening clears the prior answer so it surfaces again.

### Verify the connection

```sh
npm run dev                 # start Synapse (API on 127.0.0.1:3001)
opencode mcp list           # should show: ✓ synapse connected
opencode mcp debug synapse  # HTTP response: 200 OK
```

Or probe the endpoint directly:

```sh
curl -s -X POST http://127.0.0.1:3001/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"curl","version":"0"}}}'
```

Example prompt to try in OpenCode:

> Use the Synapse MCP server. List my boards, show cards assigned to opencode,
> claim one ready card, and fetch its prompt.

### Auth

No auth by default (local only). To require a token, set `SYNAPSE_MCP_TOKEN`;
the `/mcp` endpoint then requires `Authorization: Bearer <token>`, which you can
supply via the `headers` field in the `opencode.json` MCP config:

```jsonc
"synapse": {
  "type": "remote",
  "url": "http://127.0.0.1:3001/mcp",
  "headers": { "Authorization": "Bearer {env:SYNAPSE_MCP_TOKEN}" },
  "enabled": true
}
```

## Realtime updates

The server exposes a WebSocket endpoint at `/ws`. Every REST write and MCP
write tool publishes a typed event envelope (`{type, timestamp, payload}`)
to all connected clients — e.g. `CardCreated`, `CardMoved`, `CardClaimed`,
`WorkerUpdated`, `PromptFrozen`, `QuestionAsked`, `QuestionAnswered`,
`QuestionDismissed`. The web UI subscribes and refetches board
data (debounced) when an event for the current board arrives, so changes
made by agents over MCP appear without a manual refresh.

The connection status pill in the top nav shows LIVE / CONNECTING / OFFLINE.
Clients reconnect automatically with exponential backoff; the server pings
every 30s and drops connections that miss a heartbeat. Everything is
in-memory — no external broker required.

## Troubleshooting

- **Port already in use** — another process is on `3001` (API) or `5173` (web).
  Stop it, or change the Vite port. The API binds `127.0.0.1:3001`.
- **Database looks stale or corrupt** — reset it with `rm ./data/synapse.db*`.
- **MCP server not connecting** — confirm `npm run dev` is running, then check
  `opencode mcp list`. If you set `SYNAPSE_MCP_TOKEN`, ensure the `Authorization`
  header is configured in `opencode.json`.
- **Web build fails on type errors** — `npm run build --workspace=web` runs
  `tsc -b` first; fix the reported type errors before rebuilding.

## Repository

https://github.com/excitingbuddha/Synapse

Design spec: docs/superpowers/specs/2026-06-10-agent-workbench-design.md
