import type { DB } from './db'
import { renderPrompt } from './prompt'

export function slugify(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '')
  return slug || 'card'
}

export interface TaskExport {
  filename: string
  content: string
  cwd: string
  sessionTitle: string
}

export function buildTaskExport(db: DB, cardId: number | string): TaskExport | null {
  const card = db.prepare('SELECT * FROM cards WHERE id = ?').get(cardId) as any
  if (!card) return null
  const board = db.prepare('SELECT * FROM boards WHERE id = ?').get(card.board_id) as any
  const worker = card.worker_id
    ? (db.prepare('SELECT * FROM workers WHERE id = ?').get(card.worker_id) as any)
    : null
  const links = db
    .prepare("SELECT * FROM card_links WHERE card_id = ? AND (type IS NULL OR type != 'opencode-task') ORDER BY position")
    .all(card.id) as any[]

  const prompt =
    card.prompt_frozen !== null ? card.prompt_frozen : renderPrompt(db, card.id)!.rendered

  const cwd = (worker?.default_working_dir || card.repo || board.repo || '<repo-dir>').trim() || '<repo-dir>'

  const val = (v: string) => (v && v.trim() !== '' ? v : '_(none)_')

  const sections: string[] = [
    `# ${card.title}`,
    '',
    '## Metadata',
    `- Repo: ${val(card.repo)}`,
    `- Branch: ${val(card.branch)}`,
    `- Worker: ${worker ? `${worker.name} (${worker.agent_type || 'unspecified'})` : '_(none)_'}`,
    `- Working dir: ${val(worker?.default_working_dir ?? '')}`,
    '',
    '## Context',
    val(card.context),
    '',
    '## Acceptance Criteria',
    val(card.acceptance_criteria),
    '',
    '## Constraints',
    val(card.constraints),
    '',
    '## Links / Artifacts',
    links.length
      ? links.map((l) => `- [${l.label}](${l.url})`).join('\n')
      : '_(none)_',
    '',
    '## Prompt',
    '```',
    prompt,
    '```',
    '',
  ]

  const sessionTitle = `${worker?.name?.trim() || 'OC'} | ${card.title}`

  return {
    filename: `${card.id}-${slugify(card.title)}.md`,
    content: sections.join('\n'),
    cwd,
    sessionTitle,
  }
}
