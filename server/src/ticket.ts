import type { DB } from './db'
import { renderPrompt } from './prompt'

export function buildTicket(db: DB, cardId: number | string): string | null {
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

  const val = (v: string | null | undefined) => (v && v.trim() !== '' ? v : '_(none)_')

  const constraints = [card.constraints, card.do_not_do]
    .filter((v) => v && v.trim() !== '')
    .join('\n\n')

  const linkLines: string[] = []
  if (card.pr_url && card.pr_url.trim() !== '') {
    linkLines.push(`- [PR](${card.pr_url})`)
  }
  for (const l of links) {
    linkLines.push(`- [${l.label}](${l.url})`)
  }

  const sections: string[] = [
    `# ${card.title}`,
    '',
    '## Goal',
    val(card.goal),
    '',
    '## Context',
    val(card.context),
    '',
    '## Scope',
    `- Repo: ${val(card.repo)}`,
    `- Branch: ${val(card.branch)}`,
    `- Worker: ${worker ? `${worker.name} (${worker.agent_type || 'unspecified'})` : '_(none)_'}`,
    `- Priority: ${val(card.priority)}`,
    '',
    '## Requirements',
    '_(none)_',
    '',
    '## Acceptance Criteria',
    val(card.acceptance_criteria),
    '',
    '## Constraints / Do Not Do',
    constraints !== '' ? constraints : '_(none)_',
    '',
    '## Expected Output',
    val(card.expected_output),
    '',
    '## Links / References',
    linkLines.length ? linkLines.join('\n') : '_(none)_',
    '',
    '## Agent Prompt',
    '```',
    prompt,
    '```',
    '',
  ]

  return sections.join('\n')
}
