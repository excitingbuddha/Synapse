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

## Stack

React + Vite + dnd-kit · Hono · better-sqlite3 · Vitest

Design spec: docs/superpowers/specs/2026-06-10-agent-workbench-design.md
