# Card Workflow Fix Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the card-detail workflow so completion persists task metadata (repo/branch/pr_url) and note "links" no longer render as broken navigation anchors.

**Architecture:** Two server-side MCP tool enhancements (no data-model change) plus one frontend rendering fix. `mark_card_done` gains optional `repo`/`branch`/`pr_url` params that PATCH the card; `add_card_link` auto-populates the card's `pr_url` when the link is a PR. `CardDetailPanel` renders `type === 'note'` rows as plain text and only anchors valid URLs.

**Tech Stack:** Hono + better-sqlite3 + zod + vitest (server), React + Vite (web).

---

### Task 1: `mark_card_done` persists completion metadata

**Files:**
- Modify: `server/src/mcp/tools.ts:290-306`
- Test: `server/test/mcp.test.ts`

- [ ] **Step 1: Write the failing test**

Add inside the existing top-level `describe` block in `server/test/mcp.test.ts`:

```ts
it('mark_card_done persists repo/branch/pr_url onto the card', async () => {
  const { payload } = await callTool('mark_card_done', {
    card_id: cardId,
    summary: 'shipped',
    repo: 'agent-ops',
    branch: 'feat/x',
    pr_url: 'https://github.com/betikake/agent-ops/pull/7',
  })
  expect(payload.repo).toBe('agent-ops')
  expect(payload.branch).toBe('feat/x')
  expect(payload.pr_url).toBe('https://github.com/betikake/agent-ops/pull/7')
  expect(payload.column).toBe('Done')
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test --workspace=server -- mcp.test.ts -t "persists repo"`
Expected: FAIL — `payload.repo` is `''` (tool ignores the new args).

- [ ] **Step 3: Implement the change**

Replace the `mark_card_done` registration body (tools.ts:290-306) with:

```ts
  server.registerTool(
    'mark_card_done',
    {
      description: 'Move a card to the Done column and optionally record a summary note.',
      inputSchema: {
        card_id: z.number().int(),
        summary: z.string().optional(),
        repo: z.string().optional(),
        branch: z.string().optional(),
        pr_url: z.string().optional(),
      },
    },
    async ({ card_id, summary, repo, branch, pr_url }) => {
      const card = getCard(db, card_id)
      if (!card) return err(`card ${card_id} not found`)
      const col = findColumn(db, card.board_id, 'Done')
      if (!col) return err(`no "Done" column on board ${card.board_id}`)
      moveToColumn(db, card, col)
      const sets: string[] = []
      const vals: any[] = []
      if (repo !== undefined) { sets.push('repo = ?'); vals.push(repo) }
      if (branch !== undefined) { sets.push('branch = ?'); vals.push(branch) }
      if (pr_url !== undefined) { sets.push('pr_url = ?'); vals.push(pr_url) }
      if (sets.length) {
        db.prepare(`UPDATE cards SET ${sets.join(', ')}, updated_at = datetime('now') WHERE id = ?`).run(...vals, card_id)
      }
      if (summary) appendLink(db, card_id, new Date().toISOString(), `Done: ${summary}`, 'note')
      publish('CardCompleted', { boardId: card.board_id, cardId: card_id, toColumnId: col.id })
      return ok(fullCard(db, getCard(db, card_id)))
    }
  )
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test --workspace=server -- mcp.test.ts -t "persists repo"`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/mcp/tools.ts server/test/mcp.test.ts
git commit -m "feat(mcp): mark_card_done persists repo/branch/pr_url"
```

---

### Task 2: `add_card_link` auto-populates `pr_url` for PR links

**Files:**
- Modify: `server/src/mcp/tools.ts:251-270`
- Test: `server/test/mcp.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
it('add_card_link sets card.pr_url when the link is a PR', async () => {
  await callTool('add_card_link', {
    card_id: cardId,
    label: 'PR #9',
    url: 'https://github.com/betikake/agent-ops/pull/9',
  })
  const { payload } = await callTool('get_card', { card_id: cardId })
  expect(payload.pr_url).toBe('https://github.com/betikake/agent-ops/pull/9')
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test --workspace=server -- mcp.test.ts -t "sets card.pr_url"`
Expected: FAIL — `payload.pr_url` is `''`.

- [ ] **Step 3: Implement the change**

Replace the `add_card_link` handler body (tools.ts:262-269) with:

```ts
    async ({ card_id, label, url, type }) => {
      const card = getCard(db, card_id)
      if (!card) return err(`card ${card_id} not found`)
      const link = appendLink(db, card_id, label, url, type ?? null)
      const isPr = type === 'pr' || /\/pull\/\d+/.test(url)
      if (isPr) {
        db.prepare("UPDATE cards SET pr_url = ?, updated_at = datetime('now') WHERE id = ?").run(url, card_id)
      } else {
        touchCard(db, card_id)
      }
      publish('CardLinkAdded', { boardId: card.board_id, cardId: card_id, link })
      return ok(link)
    }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test --workspace=server -- mcp.test.ts -t "sets card.pr_url"`
Expected: PASS.

- [ ] **Step 5: Run the full server suite (guard the existing add_card_link test)**

Run: `npm test --workspace=server -- mcp.test.ts`
Expected: PASS — the existing `add_card_link inserts a typed link with next position` test (mcp.test.ts:189-198) still passes; the new PR branch only adds a card UPDATE.

- [ ] **Step 6: Commit**

```bash
git add server/src/mcp/tools.ts server/test/mcp.test.ts
git commit -m "feat(mcp): add_card_link auto-populates card.pr_url for PR links"
```

---

### Task 3: Frontend renders notes as text, only anchors valid URLs

**Files:**
- Modify: `web/src/components/CardDetailPanel.tsx:256-262`

- [ ] **Step 1: Add a URL guard helper**

Above the component's `return` (near the other helpers, before the JSX), add:

```ts
  const isHttpUrl = (s: string) => /^https?:\/\//i.test(s.trim())
```

- [ ] **Step 2: Replace the link/note row rendering (lines 256-262)**

Replace:

```tsx
              {card.links.map((l) => (
                <li key={l.id}>
                  <a href={l.url} target="_blank" rel="noreferrer">{l.label}</a>
                  {l.type && <span className="chip">{l.type}</span>}
                  <button className="ghost" onClick={() => api.links.remove(l.id).then(reload)}>×</button>
                </li>
              ))}
```

with:

```tsx
              {card.links.map((l) => (
                <li key={l.id}>
                  {l.type === 'note' ? (
                    <span className="note-text">{l.url}</span>
                  ) : isHttpUrl(l.url) ? (
                    <a href={l.url} target="_blank" rel="noreferrer">{l.label}</a>
                  ) : (
                    <span className="note-text">{l.label}</span>
                  )}
                  {l.type && <span className="chip">{l.type}</span>}
                  <button className="ghost" onClick={() => api.links.remove(l.id).then(reload)}>×</button>
                </li>
              ))}
```

Rationale: notes (`type === 'note'`) store their text in `l.url`, so show that text plainly. Non-note rows anchor only when `l.url` is a real http(s) URL; otherwise show the label as text. Never produces a relative-navigation anchor.

- [ ] **Step 3: Typecheck / build**

Run: `npm run build --workspace=web`
Expected: PASS (tsc + vite build succeed).

- [ ] **Step 4: Commit**

```bash
git add web/src/components/CardDetailPanel.tsx
git commit -m "fix(web): render card notes as text, only anchor valid URLs"
```

---

### Task 4: Full validation + manual smoke

- [ ] **Step 1: Run the full server test suite**

Run: `npm test --workspace=server`
Expected: all files PASS.

- [ ] **Step 2: Build both workspaces**

Run: `npm run build --workspace=server && npm run build --workspace=web`
Expected: both succeed.

- [ ] **Step 3: Manual frontend smoke (document result in final report)**

With the dev server running, open a card with a note and a PR link:
- The note row shows its text, is NOT a clickable anchor, and clicking it does nothing / does not navigate.
- A PR link row is a working external anchor (new tab).
- Adding a PR link via MCP populates the card's PR URL field.
- `mark_card_done` with repo/branch/pr_url fills those Overview fields.

- [ ] **Step 4: Commit any final touch-ups (if needed)**

```bash
git add -A
git commit -m "chore: card workflow fix validation"
```

---

## Self-Review Notes

- **Spec coverage:** Task 1 → metadata persistence on completion; Task 2 → smart PR notes/pr_url; Task 3 → note click behavior + blank/non-URL never anchors; Task 4 → validation (`npm test`, `npm run build`, manual smoke). Server/MCP tests added (Q2: no frontend test infra).
- **No data-model change:** reuses existing `cards.repo/branch/pr_url` columns and `card_links` rows.
- **Existing-contract guard:** existing note tests (mcp.test.ts:181-212) still assert note text lives in `url` — unchanged by this plan. The new frontend rendering relies on that same contract.
