import { z } from 'zod'
import { existsSync, readFileSync } from 'node:fs'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { DB } from '../db'
import { renderPrompt } from '../prompt'
import { publish } from '../realtime/publisher'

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

function cardSummary(db: DB, card: any) {
  return {
    id: card.id,
    title: card.title,
    column: columnName(db, card.column_id),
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
  return {
    id: card.id,
    board_id: card.board_id,
    column: columnName(db, card.column_id),
    column_id: card.column_id,
    title: card.title,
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
      description: 'List cards on a board, optionally filtered by column name, worker, or priority.',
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
    'get_card',
    {
      description: 'Get the full details of a card including all text fields and links.',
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
      db.prepare("UPDATE cards SET worker_id = ?, updated_at = datetime('now') WHERE id = ?").run(worker_id, card_id)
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
      description: 'Append a timestamped progress note to a card (stored as a note link).',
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
      description: 'Add a link to a card (e.g. a PR or artifact URL).',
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
      description: 'Move a card to the Blocked column and record the reason as a note.',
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
        'Ask a human a question about a card. Surfaces the card as needing human input. Returns the created question.',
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
          'INSERT INTO card_questions (card_id, question, context, asked_by) VALUES (?, ?, ?, ?)',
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
        'Get all questions for a card, grouped by status (open, answered, dismissed).',
      inputSchema: { card_id: z.number() },
    },
    async ({ card_id }) => {
      const card = getCard(db, card_id)
      if (!card) return err(`card ${card_id} not found`)
      const rows = db
        .prepare('SELECT * FROM card_questions WHERE card_id = ? ORDER BY created_at, id')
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
      description: 'Get only the unresolved (open) questions for a card.',
      inputSchema: { card_id: z.number() },
    },
    async ({ card_id }) => {
      const card = getCard(db, card_id)
      if (!card) return err(`card ${card_id} not found`)
      const rows = db
        .prepare(
          "SELECT * FROM card_questions WHERE card_id = ? AND status = 'open' ORDER BY created_at, id",
        )
        .all(card_id)
      return ok(rows)
    }
  )
}
