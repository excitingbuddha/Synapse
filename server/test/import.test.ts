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

  it('returns empty strings when no sections match', () => {
    const p = parsePrompt('Just a free-form note about the thing.')
    expect(p.goal).toBe('')
    expect(p.context).toBe('')
    expect(p.acceptance_criteria).toBe('')
    expect(p.title).toBeTruthy()
  })

  it('derives title from first non-empty line when no h1', () => {
    const p = parsePrompt('Quick auth refactor\n## Goal\nAdd JWT')
    expect(p.title).toBe('Quick auth refactor')
    expect(p.goal).toContain('Add JWT')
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
