# Automatic Worker Registration — Design

Card: #15 "Automatic worker registration for OpenCode agents" (board: Sportsbook)

## Goal

Let an OpenCode agent register itself with Synapse using a friendly name on
startup. The server performs create-or-get: look up a worker by name, reuse it
if found, create it if not, and return the worker id. The call is idempotent and
safe to run on every startup.

## Problem

Today workers must be created manually before an agent has a worker id to claim
cards. This adds friction when starting agents, spinning up several at once,
creating temporary agents, or onboarding new users.

## Design

### Shared helper: `registerWorker`

A single create-or-get helper used by both the REST endpoint and the MCP tool,
defined alongside the workers route.

Input:

- `name` (required)
- optional: `agent_type`, `model`, `environment`, `default_working_dir`, `notes`

Behavior:

1. Normalize `name`: trim leading/trailing whitespace. Reject if empty after
   trim (validation error).
2. Matching is case-sensitive for now. (No evidence existing workers rely on
   case-insensitive names; revisit only if that changes.)
3. Inside a single synchronous `better-sqlite3` transaction:
   - `SELECT * FROM workers WHERE name = ? ORDER BY id LIMIT 1`
   - If a row exists, return it (reuse, no mutation). When duplicate names
     already exist, the lowest `id` is returned.
   - Otherwise `INSERT` the new worker and return the created row.
4. Publish `WorkerUpdated` only when a worker is created (reuse is silent).

Return value:

```
{ worker: <worker row>, created: <boolean> }
```

`created` is `true` when a new worker was inserted, `false` when an existing one
was reused.

### Concurrency

better-sqlite3 is synchronous and the server is single-threaded, so a
`db.transaction()` wrapping SELECT-then-INSERT is atomic. Repeated or rapid
registration with the same name cannot create duplicate rows. No schema change,
no migration, no UNIQUE index required.

### Surfaces

Both call the same `registerWorker` helper:

1. **MCP tool `register_worker`** — for agents. Input as above; returns
   `{ worker, created }`.
2. **REST `POST /api/workers/register`** — for HTTP clients. Same body; returns
   `200` with `{ worker, created }`.

### Idempotency / non-mutation

Re-registering an existing name returns the same worker id and does NOT
overwrite the stored fields. Optional fields are applied only on creation. This
keeps re-registration non-destructive and backward compatible.

### Existing duplicates

This change does not clean up workers that already share a name. When duplicates
exist, registration deterministically reuses the lowest `id`. Cleanup of
pre-existing duplicates is out of scope.

## Backward compatibility

- Existing `GET/POST/PATCH/DELETE /api/workers` are unchanged.
- Manually created workers continue to work.
- No migration; `workers.name` stays non-unique.

## Testing

`server/test/workers.test.ts`:

- Register creates a worker and returns `created: true`.
- Registering the same name again returns the same id and `created: false`.
- Rapid repeated registration yields exactly one row (`SELECT COUNT(*)`).
- `" Agent "` and `"Agent"` resolve to the same single worker (trim applied).
- Missing/blank name → 400.

`server/test/mcp.test.ts`:

- `register_worker` creates on first call (`created: true`).
- `register_worker` reuses on second call (`created: false`, same id).

## Documentation

README:

- Add `register_worker` to the MCP Write tools list.
- Add a "Startup / self-registration" example: an agent registers by friendly
  name on startup and receives a worker id, with a note that the call is safe to
  repeat.

## Out of scope

- Deduplicating pre-existing duplicate worker names.
- Case-insensitive name matching.
- Mutating fields of a reused worker.
