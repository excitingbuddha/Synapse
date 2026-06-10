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

## Stack

React + Vite + dnd-kit · Hono · better-sqlite3 · Vitest

Design spec: docs/superpowers/specs/2026-06-10-agent-workbench-design.md
