# Agent Workbench

Local-first Trello-like board for managing AI coding agent tasks. Create cards,
assign workers (agent profiles), generate copy-ready prompts, track work through
customizable columns.

## Run

    npm install
    npm run dev

- Web UI: http://localhost:5173
- API: http://127.0.0.1:3001 (local only)
- DB: ./data/agent-ops.db (override with AGENT_OPS_DB env var)

## Test

    npm test

## Export to OpenCode

From a card's detail panel, click **Export to OpenCode** in the prompt section.
It writes a markdown task file (card title, repo/branch/worker, context,
acceptance criteria, constraints, links, and the frozen-or-live prompt) to:

    ./opencode-tasks/<card-id>-<slug>.md

Override the output folder with the `AGENT_OPS_TASKS_DIR` env var. The exported
path is added back to the card as an `opencode-task` artifact link, and a
copyable command is shown:

    cd <repo-working-dir>
    opencode

Run that in the target repo, then paste/use the generated task file with your
agent. Re-exporting overwrites the prior file (after confirmation) and replaces
the artifact link.

## MCP integration

The backend also exposes a [Model Context Protocol](https://opencode.ai/docs/mcp-servers)
server at `http://127.0.0.1:3001/mcp`, letting OpenCode read tasks and update
progress directly on the board (complementing the export-to-file flow above).

Add this to your `opencode.json` (project or `~/.config/opencode/`):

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

Tools are exposed prefixed with the server name (e.g. `agentworkbench_list_cards`):

- **Read:** `list_boards`, `list_cards`, `get_card`, `get_card_prompt`, `get_opencode_task`
- **Write:** `claim_card`, `update_card_status`, `add_card_note`, `add_card_link`,
  `mark_card_blocked`, `mark_card_done`

Typical loop: `list_cards` (e.g. `column: "Ready"`) → `claim_card` (auto-moves
Backlog/Ready cards to In Progress) → `get_card_prompt` → work → `add_card_note` /
`add_card_link` for progress and the PR → `mark_card_done` or `mark_card_blocked`.
Updates land in the same SQLite DB the web UI reads, so the board reflects them on
its next refresh.

### Auth

No auth by default (local only). To require a token, set `AGENT_OPS_MCP_TOKEN`;
the `/mcp` endpoint then requires `Authorization: Bearer <token>`, which you can
supply via the `headers` field in the `opencode.json` MCP config.

## Stack

React + Vite + dnd-kit · Hono · better-sqlite3 · Vitest

Design spec: docs/superpowers/specs/2026-06-10-agent-workbench-design.md
