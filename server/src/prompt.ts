import { createHash } from 'node:crypto'
import type { DB } from './db'

export function renderPrompt(db: DB, cardId: number | string): { rendered: string; hash: string } | null {
  const card = db.prepare('SELECT * FROM cards WHERE id = ?').get(cardId) as any
  if (!card) return null
  const board = db.prepare('SELECT * FROM boards WHERE id = ?').get(card.board_id) as any
  const worker = card.worker_id
    ? (db.prepare('SELECT * FROM workers WHERE id = ?').get(card.worker_id) as any)
    : null

  const workerProfile = worker
    ? [
        `Name: ${worker.name}`,
        worker.agent_type && `Agent: ${worker.agent_type}`,
        worker.model && `Model: ${worker.model}`,
        worker.environment && `Environment: ${worker.environment}`,
        worker.default_working_dir && `Working dir: ${worker.default_working_dir}`,
        worker.notes && `Notes: ${worker.notes}`,
      ].filter(Boolean).join('\n')
    : ''

  const values: Record<string, string> = {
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
    pr_url: card.pr_url,
    worker_profile: workerProfile,
  }

  const rendered = board.prompt_template.replace(
    /\{\{(\w+)\}\}/g,
    (_: string, key: string) => {
      const v = Object.prototype.hasOwnProperty.call(values, key) ? values[key] : undefined
      if (v === undefined) return `{{${key}}}`
      return v.trim() === '' ? '_(none)_' : v
    }
  )

  const hash = createHash('sha256')
    .update(JSON.stringify(values) + board.prompt_template)
    .digest('hex')

  return { rendered, hash }
}
