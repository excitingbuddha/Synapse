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
