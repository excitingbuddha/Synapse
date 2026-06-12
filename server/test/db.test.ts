import { describe, it, expect } from 'vitest'
import { createDb } from '../src/db'

describe('createDb', () => {
  it('bootstraps schema and seeds nothing', () => {
    const db = createDb(':memory:')
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .all()
      .map((r: any) => r.name)
    expect(tables).toEqual(
      expect.arrayContaining(['boards', 'columns', 'cards', 'card_links', 'workers'])
    )
  })

  it('enforces foreign keys', () => {
    const db = createDb(':memory:')
    expect(() =>
      db.prepare("INSERT INTO columns (board_id, name, position) VALUES (999, 'x', 0)").run()
    ).toThrow()
  })
})

describe('plan/build migration', () => {
  it('adds card_type, plan_status, parent_card_id columns', () => {
    const db = createDb(':memory:')
    const cols = db.prepare('PRAGMA table_info(cards)').all() as { name: string }[]
    const names = cols.map((c) => c.name)
    expect(names).toContain('card_type')
    expect(names).toContain('plan_status')
    expect(names).toContain('parent_card_id')
  })

  it('applies defaults: card inserted without new columns gets card_type build and NULL plan_status/parent_card_id', () => {
    const db = createDb(':memory:')
    db.prepare("INSERT INTO boards (name, prompt_template) VALUES ('B', '')").run()
    const boardId = (db.prepare('SELECT id FROM boards').get() as { id: number }).id
    db.prepare("INSERT INTO columns (board_id, name, position) VALUES (?, 'Backlog', 0)").run(boardId)
    const colId = (
      db.prepare('SELECT id FROM columns WHERE board_id = ? ORDER BY position LIMIT 1').get(boardId) as {
        id: number
      }
    ).id
    db.prepare('INSERT INTO cards (board_id, column_id, position, title) VALUES (?, ?, 0, ?)').run(
      boardId,
      colId,
      'T'
    )
    const card = db
      .prepare('SELECT card_type, plan_status, parent_card_id FROM cards WHERE title = ?')
      .get('T') as any
    expect(card.card_type).toBe('build')
    expect(card.plan_status).toBeNull()
    expect(card.parent_card_id).toBeNull()
  })
})

describe('card_questions migration', () => {
  it('creates the card_questions table', () => {
    const db = createDb(':memory:')
    const cols = db.prepare('PRAGMA table_info(card_questions)').all() as { name: string }[]
    const names = cols.map((c) => c.name)
    expect(names).toEqual(
      expect.arrayContaining([
        'id',
        'card_id',
        'question',
        'context',
        'answer',
        'status',
        'asked_by',
        'answered_by',
        'created_at',
        'answered_at',
        'updated_at',
        'kind',
        'resolution',
      ])
    )
  })

  it('defaults kind to question and resolution to null', () => {
    const db = createDb(':memory:')
    db.prepare("INSERT INTO boards (name, prompt_template) VALUES ('B', '')").run()
    db.prepare("INSERT INTO columns (board_id, name, position) VALUES (1, 'Backlog', 0)").run()
    db.prepare("INSERT INTO cards (board_id, column_id, title, position) VALUES (1, 1, 'C', 0)").run()
    db.prepare("INSERT INTO card_questions (card_id, question) VALUES (1, 'Q')").run()
    const row = db.prepare('SELECT kind, resolution FROM card_questions WHERE id = 1').get() as {
      kind: string
      resolution: string | null
    }
    expect(row.kind).toBe('question')
    expect(row.resolution).toBeNull()
  })
})
