import { z } from 'zod'
import { existsSync, readFileSync } from 'node:fs'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { DB } from '../db'
import { renderPrompt } from '../prompt'
import { publish } from '../realtime/publisher'
import { registerWorker } from '../routes/workers'

type Result = { content: { type: 'text'; text: string }[]; isError?: boolean }

function ok(data: unknown): Result {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] }
}

function err(message: string): Result {
  return { content: [{ type: 'text', text: JSON.stringify({ error: message }) }], isError: true }
}

function getCard(db: DB, id: number): any {
  return db.prepare('SELECT * FROM cards WHERE id = ?').get(id)
}

function columnName(db: DB, columnId: number): string {
  const col = db.prepare('SELECT name FROM columns WHERE id = ?').get(columnId) as any
  return col ? col.name : ''
}

function promptStatus(db: DB, card: any): { rendered: string; status: 'live' | 'frozen' | 'stale' } {
  const live = renderPrompt(db, card.id)!
  if (card.prompt_frozen === null) return { rendered: live.rendered, status: 'live' }
  const status = card.prompt_frozen_hash === live.hash ? 'frozen' : 'stale'
  return { rendered: card.prompt_frozen, status }
}

function cardLinks(db: DB, cardId: number): any[] {
  return db
    .prepare('SELECT * FROM card_links WHERE card_id = ? ORDER BY position')
    .all(cardId)
}

function appendLink(db: DB, cardId: number, label: string, url: string, type: string | null): any {
  const max = db
    .prepare('SELECT COALESCE(MAX(position), -1) AS m FROM card_links WHERE card_id = ?')
    .get(cardId) as { m: number }
  const info = db
    .prepare('INSERT INTO card_links (card_id, label, url, type, position) VALUES (?, ?, ?, ?, ?)')
    .run(cardId, label, url, type, max.m + 1)
  return db.prepare('SELECT * FROM card_links WHERE id = ?').get(info.lastInsertRowid)
}

function touchCard(db: DB, cardId: number): void {
  db.prepare("UPDATE cards SET updated_at = datetime('now') WHERE id = ?").run(cardId)
}

function doneColumnId(db: DB, boardId: number): number | null {
  const named = db
    .prepare("SELECT id FROM columns WHERE board_id = ? AND lower(name) = 'done'")
    .get(boardId) as { id: number } | undefined
  if (named) return named.id
  const last = db
    .prepare('SELECT id FROM columns WHERE board_id = ? ORDER BY position DESC LIMIT 1')
    .get(boardId) as { id: number } | undefined
  return last?.id ?? null
}

function planChildren(db: DB, card: any) {
  const doneCol = doneColumnId(db, card.board_id)
  const rows = db
    .prepare(
      `SELECT id, title, column_id, position FROM cards WHERE parent_card_id = ? ORDER BY position`,
    )
    .all(card.id) as { id: number; title: string; column_id: number; position: number }[]
  return rows.map((ch) => ({
    id: ch.id,
    title: ch.title,
    column: columnName(db, ch.column_id),
    done: ch.column_id === doneCol,
  }))
}

function planRollup(children: { done: boolean }[]) {
  const done = children.filter((ch) => ch.done).length
  return { total: children.length, done, remaining: children.length - done }
}

function buildParent(db: DB, card: any) {
  if (card.parent_card_id == null) return null
  const parent = db
    .prepare('SELECT id, title, plan_status FROM cards WHERE id = ?')
    .get(card.parent_card_id) as { id: number; title: string; plan_status: string | null } | undefined
  return parent ?? null
}

function cardSummary(db: DB, card: any) {
  return {
    id: card.id,
    title: card.title,
    column: columnName(db, card.column_id),
    card_type: card.card_type,
    plan_status: card.plan_status,
    parent_card_id: card.parent_card_id,
    priority: card.priority,
    worker_id: card.worker_id,
    repo: card.repo,
    branch: card.branch,
    prompt_status: promptStatus(db, card).status,
  }
}

function fullCard(db: DB, card: any) {
  const worker = card.worker_id
    ? db.prepare('SELECT id, name, agent_type FROM workers WHERE id = ?').get(card.worker_id)
    : null
  const base = {
    id: card.id,
    board_id: card.board_id,
    column: columnName(db, card.column_id),
    column_id: card.column_id,
    title: card.title,
    card_type: card.card_type,
    plan_status: card.plan_status,
    parent_card_id: card.parent_card_id,
    repo: card.repo,
    branch: card.branch,
    goal: card.goal,
    context: card.context,
    acceptance_criteria: card.acceptance_criteria,
    constraints: card.constraints,
    expected_output: card.expected_output,
    do_not_do: card.do_not_do,
    priority: card.priority,
    worker,
    pr_url: card.pr_url,
    pr_status: card.pr_status,
    pr_number: card.pr_number,
    updated_at: card.updated_at,
    links: cardLinks(db, card.id),
  }
  if (card.card_type === 'plan') {
    const children = planChildren(db, card)
    return { ...base, children, rollup: planRollup(children) }
  }
  return { ...base, parent: buildParent(db, card) }
}

function isHttpUrl(value: string): boolean {
  try {
    const u = new URL(value)
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

function findColumn(db: DB, boardId: number, name: string): any {
  return db
    .prepare('SELECT * FROM columns WHERE board_id = ? AND lower(name) = lower(?)')
    .get(boardId, name)
}

function moveToColumn(db: DB, card: any, column: any): void {
  const max = db
    .prepare('SELECT COALESCE(MAX(position), -1) AS m FROM cards WHERE column_id = ?')
    .get(column.id) as { m: number }
  db.prepare("UPDATE cards SET column_id = ?, position = ?, updated_at = datetime('now') WHERE id = ?")
    .run(column.id, max.m + 1, card.id)
}

export function registerTools(server: McpServer, db: DB): void {
  server.registerTool(
    'list_boards',
    { description: 'List all boards.', inputSchema: {} },
    async () => {
      const rows = db.prepare('SELECT id, name FROM boards ORDER BY id').all()
      return ok(rows)
    }
  )

  server.registerTool(
    'list_cards',
    {
      description:
        'List cards on a board, optionally filtered by column name, worker, or priority. ' +
        'Each card includes card_type ("plan" or "build"), plan_status, and parent_card_id so you can tell ' +
        'planning work from execution work. Use this to find your assigned build cards (filter by worker_id). ' +
        'Read a card with get_card before starting. To list only plan cards use list_plan_cards.',
      inputSchema: {
        board_id: z.number().int(),
        column: z.string().optional(),
        worker_id: z.number().int().optional(),
        priority: z.enum(['low', 'med', 'high', 'urgent']).optional(),
      },
    },
    async ({ board_id, column, worker_id, priority }) => {
      const board = db.prepare('SELECT id FROM boards WHERE id = ?').get(board_id)
      if (!board) return err(`board ${board_id} not found`)
      let cards = db
        .prepare('SELECT * FROM cards WHERE board_id = ? ORDER BY column_id, position')
        .all(board_id) as any[]
      if (column) cards = cards.filter((cd) => columnName(db, cd.column_id).toLowerCase() === column.toLowerCase())
      if (worker_id !== undefined) cards = cards.filter((cd) => cd.worker_id === worker_id)
      if (priority) cards = cards.filter((cd) => cd.priority === priority)
      return ok(cards.map((cd) => cardSummary(db, cd)))
    }
  )

  server.registerTool(
    'get_ready_cards',
    {
      description:
        'List available work: cards in the Ready lane that are not yet claimed, so an autonomous agent ' +
        'can discover tasks to pick up without knowing card ids in advance. A card is "available" when it ' +
        'is in the Ready column and has no worker assigned (worker_id is null). Done and Blocked cards are ' +
        'never returned. Typical loop: register_worker -> get_ready_cards -> claim_card (the returned card ' +
        'auto-moves to In Progress) -> get_card_prompt -> work. If the list is empty, wait and poll again later. ' +
        'Returns the highest-priority, oldest cards first (urgent > high > med > low, then by position).',
      inputSchema: { board_id: z.number().int() },
    },
    async ({ board_id }) => {
      const board = db.prepare('SELECT id FROM boards WHERE id = ?').get(board_id)
      if (!board) return err(`board ${board_id} not found`)
      const ready = findColumn(db, board_id, 'Ready')
      if (!ready) return ok([])
      const order: Record<string, number> = { urgent: 0, high: 1, med: 2, low: 3 }
      const cards = db
        .prepare('SELECT * FROM cards WHERE board_id = ? AND column_id = ? AND worker_id IS NULL')
        .all(board_id, ready.id) as any[]
      cards.sort((a, b) => {
        const pa = order[a.priority] ?? 2
        const pb = order[b.priority] ?? 2
        if (pa !== pb) return pa - pb
        return a.position - b.position
      })
      return ok(cards.map((cd) => cardSummary(db, cd)))
    }
  )

  server.registerTool(
    'get_card',
    {
      description:
        'Get the full details of a card including all text fields and links. ' +
        'Response includes card_type, plan_status and parent_card_id. ' +
        'If card_type is "build" and parent_card_id is set, the response includes "parent" (the plan) ' +
        '— read that plan before starting execution. ' +
        'If card_type is "plan", the response includes "children" (its build tasks) and a "rollup" progress count. ' +
        'A "plan" card is planning/specification work; a "build" card is execution work.',
      inputSchema: { card_id: z.number().int() },
    },
    async ({ card_id }) => {
      const card = getCard(db, card_id)
      if (!card) return err(`card ${card_id} not found`)
      return ok(fullCard(db, card))
    }
  )

  server.registerTool(
    'get_card_prompt',
    {
      description: 'Get the canonical prompt for a card (frozen if frozen, otherwise live). Status is live, frozen, or stale.',
      inputSchema: { card_id: z.number().int() },
    },
    async ({ card_id }) => {
      const card = getCard(db, card_id)
      if (!card) return err(`card ${card_id} not found`)
      return ok(promptStatus(db, card))
    }
  )

  server.registerTool(
    'get_opencode_task',
    {
      description: 'Get the exported OpenCode task file for a card, if it was exported. Returns path, exists, and content.',
      inputSchema: { card_id: z.number().int() },
    },
    async ({ card_id }) => {
      const card = getCard(db, card_id)
      if (!card) return err(`card ${card_id} not found`)
      const link = db
        .prepare("SELECT * FROM card_links WHERE card_id = ? AND type = 'opencode-task' ORDER BY position DESC LIMIT 1")
        .get(card_id) as any
      if (!link) return ok({ exists: false })
      const path = link.url
      const exists = existsSync(path)
      if (!exists) return ok({ path, exists: false })
      return ok({ path, exists: true, content: readFileSync(path, 'utf8') })
    }
  )

  server.registerTool(
    'claim_card',
    {
      description: 'Assign a worker to a card. If the card is in Backlog or Ready, it auto-moves to In Progress. Will not reassign a card already claimed by a different worker unless force is true.',
      inputSchema: {
        card_id: z.number().int(),
        worker_id: z.number().int(),
        force: z.boolean().optional(),
      },
    },
    async ({ card_id, worker_id, force }) => {
      const card = getCard(db, card_id)
      if (!card) return err(`card ${card_id} not found`)
      const worker = db.prepare('SELECT id FROM workers WHERE id = ?').get(worker_id)
      if (!worker) return err(`worker ${worker_id} not found`)
      if (card.worker_id !== null && card.worker_id !== worker_id && force !== true) {
        return err(`card ${card_id} already claimed by worker ${card.worker_id}; pass force:true to reassign`)
      }
      const claimed = force === true
        ? db.prepare("UPDATE cards SET worker_id = ?, updated_at = datetime('now') WHERE id = ?").run(worker_id, card_id)
        : db
            .prepare(
              "UPDATE cards SET worker_id = ?, updated_at = datetime('now') WHERE id = ? AND (worker_id IS NULL OR worker_id = ?)",
            )
            .run(worker_id, card_id, worker_id)
      if (claimed.changes === 0) {
        const fresh = getCard(db, card_id)
        return err(`card ${card_id} already claimed by worker ${fresh.worker_id}; pass force:true to reassign`)
      }
      const current = columnName(db, card.column_id).toLowerCase()
      if (current === 'backlog' || current === 'ready') {
        const inProgress = findColumn(db, card.board_id, 'In Progress')
        if (inProgress) moveToColumn(db, getCard(db, card_id), inProgress)
      }
      publish('CardClaimed', { boardId: card.board_id, cardId: card_id, workerId: worker_id })
      return ok(fullCard(db, getCard(db, card_id)))
    }
  )

  server.registerTool(
    'update_card_status',
    {
      description: 'Move a card to a named column on its board. This is the primary progress signal.',
      inputSchema: { card_id: z.number().int(), column: z.string() },
    },
    async ({ card_id, column }) => {
      const card = getCard(db, card_id)
      if (!card) return err(`card ${card_id} not found`)
      const col = findColumn(db, card.board_id, column)
      if (!col) return err(`column "${column}" not found on board ${card.board_id}`)
      moveToColumn(db, card, col)
      publish('CardMoved', { boardId: card.board_id, cardId: card_id, fromColumnId: card.column_id, toColumnId: col.id })
      return ok(fullCard(db, getCard(db, card_id)))
    }
  )

  server.registerTool(
    'add_card_note',
    {
      description:
        'Append a timestamped progress note to a card. Use for passive context and progress updates ' +
        '(plain text is fine; notes are never rendered as clickable links). ' +
        'Do NOT use this for blocking questions that need a human answer — use ask_question instead. ' +
        'Do NOT use this to store URLs — use add_card_link for real URLs.',
      inputSchema: { card_id: z.number().int(), note: z.string().min(1) },
    },
    async ({ card_id, note }) => {
      const card = getCard(db, card_id)
      if (!card) return err(`card ${card_id} not found`)
      const link = appendLink(db, card_id, new Date().toISOString(), note, 'note')
      touchCard(db, card_id)
      publish('CardNoteAdded', { boardId: card.board_id, cardId: card_id, link })
      return ok(link)
    }
  )

  server.registerTool(
    'add_card_link',
    {
      description:
        'Add a real http(s) link to a card (e.g. a PR or artifact URL). ' +
        'The url MUST be a valid http or https URL; plain text is rejected — use add_card_note for plain-text context. ' +
        'If type is "pr" or the url is a GitHub pull-request URL, the card pr_url field is also populated. ' +
        'To report completion with branch/PR metadata, prefer mark_card_done.',
      inputSchema: {
        card_id: z.number().int(),
        label: z.string().min(1),
        url: z.string().min(1),
        type: z.string().optional(),
      },
    },
    async ({ card_id, label, url, type }) => {
      const card = getCard(db, card_id)
      if (!card) return err(`card ${card_id} not found`)
      if (!isHttpUrl(url)) {
        return err(
          `url must be a valid http(s) URL (got "${url}"); use add_card_note for plain-text context`,
        )
      }
      const link = appendLink(db, card_id, label, url, type ?? null)
      const isPr = type === 'pr' || /\/pull\/\d+/.test(url)
      if (isPr) {
        db.prepare(`UPDATE cards SET pr_url = ?, updated_at = datetime('now') WHERE id = ?`).run(url, card_id)
      } else {
        touchCard(db, card_id)
      }
      publish('CardLinkAdded', { boardId: card.board_id, cardId: card_id, link })
      return ok(link)
    }
  )

  server.registerTool(
    'mark_card_blocked',
    {
      description:
        'Move a card to the Blocked column and record the reason as a note. ' +
        'If you are blocked because you need a human decision or answer, also call ask_question ' +
        'so the question is surfaced and answerable in the UI.',
      inputSchema: { card_id: z.number().int(), reason: z.string().min(1) },
    },
    async ({ card_id, reason }) => {
      const card = getCard(db, card_id)
      if (!card) return err(`card ${card_id} not found`)
      const col = findColumn(db, card.board_id, 'Blocked')
      if (!col) return err(`no "Blocked" column on board ${card.board_id}`)
      moveToColumn(db, card, col)
      appendLink(db, card_id, new Date().toISOString(), `Blocked: ${reason}`, 'note')
      publish('CardBlocked', { boardId: card.board_id, cardId: card_id, toColumnId: col.id, reason })
      return ok(fullCard(db, getCard(db, card_id)))
    }
  )

  server.registerTool(
    'mark_card_done',
    {
      description:
        'Report completion: move the card to Done and persist delivery metadata. ' +
        'Pass branch, pr_url, and repo to record where the work landed (these are stored on the card, ' +
        'NOT just as a note), and summary to add a completion note. This is the correct way to finish a build card — ' +
        'do not store a PR URL only via add_card_note.',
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
      const fields: string[] = []
      const values: any[] = []
      if (repo !== undefined) { fields.push('repo = ?'); values.push(repo) }
      if (branch !== undefined) { fields.push('branch = ?'); values.push(branch) }
      if (pr_url !== undefined) { fields.push('pr_url = ?'); values.push(pr_url) }
      if (fields.length) {
        db.prepare(`UPDATE cards SET ${fields.join(', ')}, updated_at = datetime('now') WHERE id = ?`)
          .run(...values, card_id)
      }
      if (summary) appendLink(db, card_id, new Date().toISOString(), `Done: ${summary}`, 'note')
      publish('CardCompleted', { boardId: card.board_id, cardId: card_id, toColumnId: col.id })
      return ok(fullCard(db, getCard(db, card_id)))
    }
  )

  server.registerTool(
    'ask_question',
    {
      description:
        'Ask a human a blocking clarification question about a card. The card is surfaced in the UI as ' +
        'needing human input and the question appears in the card detail panel where a human can answer it. ' +
        'Use this (not add_card_note) whenever you need information or a decision to proceed. ' +
        'For an approval/sign-off gate (approve, reject, request changes) use request_review instead. ' +
        'Poll get_open_questions to see when it has been answered, then retrieve the answer via get_questions.',
      inputSchema: {
        card_id: z.number(),
        question: z.string(),
        context: z.string().optional(),
        asked_by: z.string().optional(),
      },
    },
    async ({ card_id, question, context, asked_by }) => {
      const card = getCard(db, card_id)
      if (!card) return err(`card ${card_id} not found`)
      const worker = card.worker_id
        ? (db.prepare('SELECT name FROM workers WHERE id = ?').get(card.worker_id) as
            | { name: string }
            | undefined)
        : undefined
      const who = asked_by ?? worker?.name ?? null
      const info = db
        .prepare(
          "INSERT INTO card_questions (card_id, question, context, asked_by, kind) VALUES (?, ?, ?, ?, 'question')",
        )
        .run(card_id, question, context ?? null, who)
      const row = db
        .prepare('SELECT * FROM card_questions WHERE id = ?')
        .get(info.lastInsertRowid as number)
      publish('QuestionAsked', { boardId: card.board_id, cardId: card_id, question: row })
      return ok(row)
    }
  )

  server.registerTool(
    'get_questions',
    {
      description:
        'Get all clarification questions for a card (kind = "question"), grouped by status ' +
        '(open, answered, dismissed). Use this to retrieve human answers to questions you asked with ' +
        'ask_question. Reviews are excluded — use get_reviews for those.',
      inputSchema: { card_id: z.number() },
    },
    async ({ card_id }) => {
      const card = getCard(db, card_id)
      if (!card) return err(`card ${card_id} not found`)
      const rows = db
        .prepare(
          "SELECT * FROM card_questions WHERE card_id = ? AND kind = 'question' ORDER BY created_at, id",
        )
        .all(card_id) as { status: string }[]
      return ok({
        open: rows.filter((q) => q.status === 'open'),
        answered: rows.filter((q) => q.status === 'answered'),
        dismissed: rows.filter((q) => q.status === 'dismissed'),
      })
    }
  )

  server.registerTool(
    'get_open_questions',
    {
      description:
        'Get only the unresolved (open) clarification questions for a card (kind = "question"). ' +
        'Poll this after ask_question; when it returns empty your questions have been answered — ' +
        'fetch the answers with get_questions and continue. Reviews are excluded — poll get_reviews for those.',
      inputSchema: { card_id: z.number() },
    },
    async ({ card_id }) => {
      const card = getCard(db, card_id)
      if (!card) return err(`card ${card_id} not found`)
      const rows = db
        .prepare(
          "SELECT * FROM card_questions WHERE card_id = ? AND status = 'open' AND kind = 'question' ORDER BY created_at, id",
        )
        .all(card_id)
      return ok(rows)
    }
  )

  server.registerTool(
    'request_review',
    {
      description:
        'Request human review/sign-off on a card before continuing — an approval or decision gate. ' +
        'Use this (not ask_question) when you need a human to approve, reject, or request changes ' +
        'on work you have done. The card is surfaced in the UI with a distinct "Review Requested" badge ' +
        'where a human responds with approved / rejected / changes_requested plus optional feedback. ' +
        'ask_question is for clarification; request_review is for approval/decision gates. ' +
        'Poll get_reviews and read the resolution + feedback once it is answered, then continue.',
      inputSchema: {
        card_id: z.number(),
        question: z.string(),
        context: z.string().optional(),
        asked_by: z.string().optional(),
      },
    },
    async ({ card_id, question, context, asked_by }) => {
      const card = getCard(db, card_id)
      if (!card) return err(`card ${card_id} not found`)
      const worker = card.worker_id
        ? (db.prepare('SELECT name FROM workers WHERE id = ?').get(card.worker_id) as
            | { name: string }
            | undefined)
        : undefined
      const who = asked_by ?? worker?.name ?? null
      const info = db
        .prepare(
          "INSERT INTO card_questions (card_id, question, context, asked_by, kind) VALUES (?, ?, ?, ?, 'review')",
        )
        .run(card_id, question, context ?? null, who)
      const row = db
        .prepare('SELECT * FROM card_questions WHERE id = ?')
        .get(info.lastInsertRowid as number)
      publish('ReviewRequested', { boardId: card.board_id, cardId: card_id, question: row })
      return ok(row)
    }
  )

  server.registerTool(
    'get_reviews',
    {
      description:
        'Get review requests for a card (kind = "review"), grouped by status (open, answered, dismissed). ' +
        'Poll this after request_review; when "open" is empty your reviews are resolved. Each answered ' +
        'review carries a resolution (approved | rejected | changes_requested) and optional free-text ' +
        'feedback in the answer field. Read the resolution to decide whether to proceed.',
      inputSchema: { card_id: z.number() },
    },
    async ({ card_id }) => {
      const card = getCard(db, card_id)
      if (!card) return err(`card ${card_id} not found`)
      const rows = db
        .prepare(
          "SELECT * FROM card_questions WHERE card_id = ? AND kind = 'review' ORDER BY created_at, id",
        )
        .all(card_id) as { status: string }[]
      return ok({
        open: rows.filter((q) => q.status === 'open'),
        answered: rows.filter((q) => q.status === 'answered'),
        dismissed: rows.filter((q) => q.status === 'dismissed'),
      })
    }
  )

  server.registerTool(
    'list_plan_cards',
    {
      description:
        'List plan cards on a board (card_type = "plan"), optionally filtered by plan_status ' +
        '(planning, review, approved, archived). Plan cards are planning/specification work; ' +
        'use get_plan_rollup or get_card to see their child build tasks and progress.',
      inputSchema: {
        board_id: z.number().int(),
        plan_status: z.enum(['planning', 'review', 'approved', 'archived']).optional(),
      },
    },
    async ({ board_id, plan_status }) => {
      const board = db.prepare('SELECT id FROM boards WHERE id = ?').get(board_id)
      if (!board) return err(`board ${board_id} not found`)
      let cards = db
        .prepare("SELECT * FROM cards WHERE board_id = ? AND card_type = 'plan' ORDER BY column_id, position")
        .all(board_id) as any[]
      if (plan_status) cards = cards.filter((cd) => cd.plan_status === plan_status)
      return ok(cards.map((cd) => cardSummary(db, cd)))
    }
  )

  server.registerTool(
    'get_plan_rollup',
    {
      description:
        'Get a plan card with its child build tasks and a progress rollup ({total, done, remaining}). ' +
        'Use this to understand a plan and track how much of its build work is complete. ' +
        'Errors if the card is not a plan.',
      inputSchema: { card_id: z.number().int() },
    },
    async ({ card_id }) => {
      const card = getCard(db, card_id)
      if (!card) return err(`card ${card_id} not found`)
      if (card.card_type !== 'plan') return err(`card ${card_id} is not a plan`)
      const children = planChildren(db, card)
      return ok({
        id: card.id,
        title: card.title,
        plan_status: card.plan_status,
        children,
        rollup: planRollup(children),
      })
    }
  )

  server.registerTool(
    'create_build_cards',
    {
      description:
        'Create build (execution) cards from a plan card, preserving plan → build lineage via parent_card_id. ' +
        'Each new build card copies the plan\'s repo/branch/goal/context/acceptance_criteria/constraints/priority ' +
        'and links, and is placed in the board\'s first column. Tasks with a title matching an existing child ' +
        '(case-insensitive) are skipped (idempotent). Errors if the card is not a plan.',
      inputSchema: {
        card_id: z.number().int(),
        tasks: z.array(z.object({ title: z.string().min(1) })).min(1),
      },
    },
    async ({ card_id, tasks }) => {
      const plan = getCard(db, card_id)
      if (!plan) return err(`card ${card_id} not found`)
      if (plan.card_type !== 'plan') return err(`card ${card_id} is not a plan`)
      const firstColRow = db
        .prepare('SELECT id FROM columns WHERE board_id = ? ORDER BY position LIMIT 1')
        .get(plan.board_id) as { id: number } | undefined
      if (!firstColRow) return err(`board ${plan.board_id} has no columns`)
      const firstColId = firstColRow.id

      const existing = db
        .prepare('SELECT title FROM cards WHERE parent_card_id = ?')
        .all(card_id) as { title: string }[]
      const existingNorm = new Set(existing.map((e) => e.title.trim().toLowerCase()))
      const planLinks = db
        .prepare('SELECT label, url, type, position FROM card_links WHERE card_id = ? ORDER BY position')
        .all(card_id) as { label: string; url: string; type: string | null; position: number }[]

      const created = db.transaction(() => {
        const out: any[] = []
        for (const t of tasks) {
          const norm = t.title.trim().toLowerCase()
          if (existingNorm.has(norm)) continue
          existingNorm.add(norm)
          const pos = (
            db
              .prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM cards WHERE column_id = ?')
              .get(firstColId) as { p: number }
          ).p
          const info = db
            .prepare(
              `INSERT INTO cards (board_id, column_id, position, title, repo, branch, goal, context,
                 acceptance_criteria, constraints, priority, card_type, parent_card_id)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'build', ?)`,
            )
            .run(
              plan.board_id, firstColId, pos, t.title.trim(),
              plan.repo, plan.branch, plan.goal, plan.context,
              plan.acceptance_criteria, plan.constraints, plan.priority, card_id,
            )
          const childId = Number(info.lastInsertRowid)
          for (const l of planLinks) {
            db
              .prepare('INSERT INTO card_links (card_id, label, url, type, position) VALUES (?, ?, ?, ?, ?)')
              .run(childId, l.label, l.url, l.type, l.position)
          }
          out.push(getCard(db, childId))
        }
        return out
      })()
      for (const child of created) {
        publish('CardCreated', { boardId: plan.board_id, card: child })
      }
      return ok({ created: created.map((cd) => cardSummary(db, cd)) })
    }
  )

  server.registerTool(
    'register_worker',
    {
      description:
        'Register an agent worker by friendly name (create-or-get). Returns the worker and whether it was created. ' +
        'Safe to call repeatedly on startup; reuses an existing worker with the same name.',
      inputSchema: {
        name: z.string().describe('Friendly worker name, e.g. "Match Listing Agent".'),
        agent_type: z.string().optional(),
        model: z.string().optional(),
        environment: z.string().optional(),
        default_working_dir: z.string().optional(),
        notes: z.string().optional(),
      },
    },
    async (args) => {
      try {
        const result = registerWorker(db, args as any)
        if (result.created) publish('WorkerUpdated', { worker: result.worker })
        return ok(result)
      } catch (e) {
        return err(e instanceof Error ? e.message : 'failed to register worker')
      }
    }
  )
}
