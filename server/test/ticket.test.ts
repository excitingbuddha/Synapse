import { describe, it, expect, beforeEach } from 'vitest'
import { createDb, type DB } from '../src/db'
import { createApp } from '../src/app'
import { buildTicket } from '../src/ticket'

let db: DB
let app: ReturnType<typeof createApp>
let cardId: number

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
  const b = await json(await post('/api/boards', { name: 'A' }))
  const cols = (await json(await app.request(`/api/boards/${b.id}`))).columns
  const card = await json(await post(`/api/boards/${b.id}/cards`, {
    title: 'Fix odds feed', columnId: cols[0].id, repo: 'excitingbuddha/synapse', branch: 'fix/odds',
    goal: 'Stop dropping ticks', context: 'Ticks vanish under load',
    acceptance_criteria: 'No dropped ticks', constraints: 'No new deps',
    do_not_do: 'Do not rewrite the parser',
    expected_output: 'Passing feed', pr_url: 'https://gh/pull/7',
  }))
  cardId = card.id
})

describe('ticket format', () => {
  it('builds all required sections with live prompt', () => {
    const ticket = buildTicket(db, cardId)!
    expect(ticket).toContain('# Fix odds feed')
    expect(ticket).toContain('## Goal')
    expect(ticket).toContain('Stop dropping ticks')
    expect(ticket).toContain('## Context')
    expect(ticket).toContain('Ticks vanish under load')
    expect(ticket).toContain('## Scope')
    expect(ticket).toContain('Repo: excitingbuddha/synapse')
    expect(ticket).toContain('Branch: fix/odds')
    expect(ticket).toContain('## Requirements')
    expect(ticket).toContain('_(none)_')
    expect(ticket).toContain('## Acceptance Criteria')
    expect(ticket).toContain('No dropped ticks')
    expect(ticket).toContain('## Constraints / Do Not Do')
    expect(ticket).toContain('No new deps')
    expect(ticket).toContain('Do not rewrite the parser')
    expect(ticket).toContain('## Expected Output')
    expect(ticket).toContain('Passing feed')
    expect(ticket).toContain('## Links / References')
    expect(ticket).toContain('- [PR](https://gh/pull/7)')
    expect(ticket).toContain('## Agent Prompt')
  })

  it('uses frozen prompt when set', async () => {
    await post(`/api/cards/${cardId}/prompt/freeze`)
    await app.request(`/api/cards/${cardId}/prompt`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ promptFrozen: 'FROZEN-TICKET-PROMPT' }),
    })
    const ticket = buildTicket(db, cardId)!
    expect(ticket).toContain('FROZEN-TICKET-PROMPT')
  })

  it('lists card links', async () => {
    await json(await post(`/api/cards/${cardId}/links`, { label: 'Spec', url: 'https://x/spec' }))
    const ticket = buildTicket(db, cardId)!
    expect(ticket).toContain('- [Spec](https://x/spec)')
  })

  it('returns null for unknown card', () => {
    expect(buildTicket(db, 99999)).toBeNull()
  })

  it('GET /cards/:id/prompt/ticket returns ticket', async () => {
    const r = await app.request(`/api/cards/${cardId}/prompt/ticket`)
    expect(r.status).toBe(200)
    const body = await json(r)
    expect(body.ticket).toContain('# Fix odds feed')
  })
})
