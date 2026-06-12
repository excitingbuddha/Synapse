import Database from 'better-sqlite3'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

export const DEFAULT_TEMPLATE = `# Task: {{title}}

## Repo
{{repo}} (branch: {{branch}})

## Goal
{{goal}}

## Context
{{context}}

## Acceptance Criteria
{{acceptance_criteria}}

## Constraints
{{constraints}}

## Worker Profile
{{worker_profile}}

## Expected Output
{{expected_output}}

## Do NOT
{{do_not_do}}
`

export type DB = Database.Database

export function createDb(path: string): DB {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new Database(path)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  db.exec(`
    CREATE TABLE IF NOT EXISTS boards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      prompt_template TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS columns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      position INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS workers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      agent_type TEXT NOT NULL DEFAULT '',
      model TEXT NOT NULL DEFAULT '',
      environment TEXT NOT NULL DEFAULT '',
      default_working_dir TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS cards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      column_id INTEGER NOT NULL REFERENCES columns(id),
      position INTEGER NOT NULL,
      title TEXT NOT NULL,
      repo TEXT NOT NULL DEFAULT '',
      branch TEXT NOT NULL DEFAULT '',
      goal TEXT NOT NULL DEFAULT '',
      context TEXT NOT NULL DEFAULT '',
      acceptance_criteria TEXT NOT NULL DEFAULT '',
      constraints TEXT NOT NULL DEFAULT '',
      expected_output TEXT NOT NULL DEFAULT '',
      do_not_do TEXT NOT NULL DEFAULT '',
      priority TEXT NOT NULL DEFAULT 'med' CHECK (priority IN ('low','med','high','urgent')),
      worker_id INTEGER REFERENCES workers(id) ON DELETE SET NULL,
      pr_url TEXT NOT NULL DEFAULT '',
      pr_status TEXT,
      pr_number INTEGER,
      prompt_frozen TEXT,
      prompt_frozen_hash TEXT,
      original_prompt TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS card_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      url TEXT NOT NULL,
      type TEXT,
      position INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS card_questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
      question TEXT NOT NULL,
      context TEXT,
      answer TEXT,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','answered','dismissed')),
      asked_by TEXT,
      answered_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      answered_at TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `)
  const cardCols = db.prepare(`PRAGMA table_info(cards)`).all() as { name: string }[]
  if (!cardCols.some((c) => c.name === 'original_prompt')) {
    db.exec(`ALTER TABLE cards ADD COLUMN original_prompt TEXT`)
  }
  if (!cardCols.some((c) => c.name === 'card_type')) {
    db.exec("ALTER TABLE cards ADD COLUMN card_type TEXT NOT NULL DEFAULT 'build' CHECK(card_type IN ('plan','build'))")
  }
  if (!cardCols.some((c) => c.name === 'plan_status')) {
    db.exec("ALTER TABLE cards ADD COLUMN plan_status TEXT DEFAULT NULL CHECK(plan_status IS NULL OR plan_status IN ('planning','review','approved','archived'))")
  }
  if (!cardCols.some((c) => c.name === 'parent_card_id')) {
    db.exec('ALTER TABLE cards ADD COLUMN parent_card_id INTEGER REFERENCES cards(id) ON DELETE SET NULL')
  }
  const questionCols = db.prepare(`PRAGMA table_info(card_questions)`).all() as { name: string }[]
  if (!questionCols.some((c) => c.name === 'kind')) {
    db.exec("ALTER TABLE card_questions ADD COLUMN kind TEXT NOT NULL DEFAULT 'question' CHECK(kind IN ('question','review'))")
  }
  if (!questionCols.some((c) => c.name === 'resolution')) {
    db.exec("ALTER TABLE card_questions ADD COLUMN resolution TEXT DEFAULT NULL CHECK(resolution IS NULL OR resolution IN ('approved','rejected','changes_requested'))")
  }
  return db
}

export const DEFAULT_COLUMNS = ['Backlog', 'Ready', 'In Progress', 'Needs Review', 'Blocked', 'Done']
