import { describe, it, expect, beforeEach } from 'vitest'
import { createDb, type DB } from '../src/db'
import { createApp } from '../src/app'
import { parsePrompt } from '../src/importPrompt'

let db: DB
let app: ReturnType<typeof createApp>
let boardId: number
let backlogId: number

const json = (r: Response) => r.json() as Promise<any>
const post = (path: string, body?: any) =>
  app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  })

beforeEach(async () => {
  db = createDb(':memory:')
  app = createApp(db)
  const b = await json(await post('/api/boards', { name: 'Import' }))
  boardId = b.id
  const detail = await json(await app.request(`/api/boards/${b.id}`))
  backlogId = detail.columns[0].id
})

describe('parsePrompt', () => {
  it('detects heading-prefixed sections', () => {
    const p = parsePrompt(`# Build auth service
## Goal
Implement JWT auth
## Context
Legacy session auth is deprecated
## Acceptance Criteria
- Login returns JWT
- Refresh works
## Constraints
No new deps
## Expected Output
PR with auth module
## Do Not Do
Do not remove session code yet`)
    expect(p.title).toBe('Build auth service')
    expect(p.goal).toContain('JWT auth')
    expect(p.context).toContain('Legacy session auth')
    expect(p.acceptance_criteria).toContain('Login returns JWT')
    expect(p.constraints).toContain('No new deps')
    expect(p.expected_output).toContain('auth module')
    expect(p.do_not_do).toContain('session code')
  })

  it('folds a no-heading prompt into context instead of dropping it', () => {
    const p = parsePrompt('Just a free-form note about the thing.\nSecond line of detail.')
    expect(p.goal).toBe('')
    expect(p.acceptance_criteria).toBe('')
    expect(p.title).toBeTruthy()
    expect(p.context).toContain('free-form note')
    expect(p.context).toContain('Second line of detail')
  })

  it('derives title from first non-empty line when no h1', () => {
    const p = parsePrompt('Quick auth refactor\n## Goal\nAdd JWT')
    expect(p.title).toBe('Quick auth refactor')
    expect(p.goal).toContain('Add JWT')
  })

  it('recognizes bold-line headings', () => {
    const p = parsePrompt('# T\n**Goal**\nShip it\n**Constraints**\nNo deps')
    expect(p.goal).toContain('Ship it')
    expect(p.constraints).toContain('No deps')
  })

  it('strips a leading "Task:" prefix from the h1 title', () => {
    const p = parsePrompt('# Task: Wire up billing\n## Goal\nx')
    expect(p.title).toBe('Wire up billing')
  })

  it('maps new heading aliases to existing fields', () => {
    const p = parsePrompt(`# T
## Description
Some background detail
## Testing
Run the suite
## Risks
Might break prod`)
    expect(p.context).toContain('Some background detail')
    expect(p.acceptance_criteria).toContain('Run the suite')
    expect(p.constraints).toContain('Might break prod')
  })

  it('preserves unknown headed sections in context instead of dropping them', () => {
    const p = parsePrompt(`# T
## Goal
Do it
## Rollout Plan
Ship behind a flag
## Open Questions
Who owns this?`)
    expect(p.goal).toContain('Do it')
    expect(p.context).toContain('**Rollout Plan**')
    expect(p.context).toContain('Ship behind a flag')
    expect(p.context).toContain('**Open Questions**')
    expect(p.context).toContain('Who owns this?')
  })

  it('appends recognized context before preserved unknown sections', () => {
    const p = parsePrompt(`# T
## Context
Primary context
## Misc
Extra stuff`)
    const idxCtx = p.context.indexOf('Primary context')
    const idxMisc = p.context.indexOf('**Misc**')
    expect(idxCtx).toBeGreaterThanOrEqual(0)
    expect(idxMisc).toBeGreaterThan(idxCtx)
  })

  it('keeps {{placeholders}} literal (does not expand on import)', () => {
    const p = parsePrompt('# T\n## Goal\nUse {{repo}} and {{branch}}')
    expect(p.goal).toContain('{{repo}}')
    expect(p.goal).toContain('{{branch}}')
  })

  it('accumulates repeated same-name headings into one field', () => {
    const p = parsePrompt('# T\n## Goal\nFirst\n## Goal\nSecond')
    expect(p.goal).toBe('First\nSecond')
  })

  it('accumulates aliases that map to the same field', () => {
    const p = parsePrompt('# T\n## Goal\nPrimary goal\n## Objective\nSecondary')
    expect(p.goal).toBe('Primary goal\nSecondary')
  })

  it('recognizes plain "Label:" section markers on their own lines', () => {
    const p = parsePrompt(`Goal:
Implement JWT auth
Context:
Legacy session auth is deprecated
Acceptance Criteria:
- Login returns JWT
Constraints:
No new deps
Expected Output:
PR with auth module
Do NOT:
Remove session code`)
    expect(p.goal).toContain('JWT auth')
    expect(p.context).toContain('Legacy session auth')
    expect(p.acceptance_criteria).toContain('Login returns JWT')
    expect(p.constraints).toContain('No new deps')
    expect(p.expected_output).toContain('auth module')
    expect(p.do_not_do).toContain('Remove session code')
  })

  it('captures inline content after a plain label', () => {
    const p = parsePrompt('Goal: Ship the thing\nConstraints: No deps')
    expect(p.goal).toBe('Ship the thing')
    expect(p.constraints).toBe('No deps')
  })

  it('does not treat an unknown "Label:" line as a section marker', () => {
    const p = parsePrompt('Goal: Do the work\nNote: this is just a sentence with a colon.')
    expect(p.goal).toContain('Do the work')
    expect(p.goal).toContain('Note: this is just a sentence with a colon.')
    expect(p.context).toBe('')
  })

  it('mixes plain labels with markdown headings', () => {
    const p = parsePrompt('# T\nGoal: Do it\n## Constraints\nNo deps')
    expect(p.goal).toBe('Do it')
    expect(p.constraints).toContain('No deps')
  })
})

describe('POST /boards/:id/cards/import', () => {
  it('creates a card with parsed fields and frozen prompt', async () => {
    const prompt = `# Ticket task
## Goal
Do the thing
## Acceptance Criteria
- thing done`
    const res = await post(`/api/boards/${boardId}/cards/import`, {
      columnId: backlogId, prompt,
    })
    expect(res.status).toBe(201)
    const card = await json(res)
    expect(card.title).toBe('Ticket task')
    expect(card.goal).toContain('Do the thing')
    expect(card.acceptance_criteria).toContain('thing done')
    expect(card.original_prompt).toBe(prompt)
    expect(card.prompt_frozen).toBe(prompt)
  })

  it('uses provided title override when supplied', async () => {
    const res = await post(`/api/boards/${boardId}/cards/import`, {
      columnId: backlogId, prompt: '## Goal\nx', title: 'My Custom Title',
    })
    const card = await json(res)
    expect(card.title).toBe('My Custom Title')
  })

  it('rejects missing prompt', async () => {
    const res = await post(`/api/boards/${boardId}/cards/import`, { columnId: backlogId })
    expect(res.status).toBe(400)
  })

  it('rejects invalid columnId', async () => {
    const res = await post(`/api/boards/${boardId}/cards/import`, {
      columnId: 9999, prompt: 'x',
    })
    expect(res.status).toBe(404)
  })

  it('validates worker_id belongs to existing worker', async () => {
    const res = await post(`/api/boards/${boardId}/cards/import`, {
      columnId: backlogId, prompt: 'x', worker_id: 999,
    })
    expect(res.status).toBe(400)
  })

  it('publishes CardCreated event with imported card', async () => {
    const res = await post(`/api/boards/${boardId}/cards/import`, {
      columnId: backlogId, prompt: '## Goal\nhi',
    })
    expect(res.status).toBe(201)
    const card = await json(res)
    const row = db.prepare('SELECT id, original_prompt, prompt_frozen FROM cards WHERE id = ?').get(card.id) as any
    expect(row.original_prompt).toBe('## Goal\nhi')
    expect(row.prompt_frozen).toBe('## Goal\nhi')
  })
})
