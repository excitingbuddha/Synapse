import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDb, type DB } from '../src/db'
import { createApp } from '../src/app'

let db: DB
let app: ReturnType<typeof createApp>
let boardId: number
let cardId: number
let workerId: number
let tasksDir: string

const json = (r: Response) => r.json() as Promise<any>
const post = (path: string, body?: any) =>
  app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  })

let rpcId = 0
async function mcpRequest(method: string, params: any = {}, headers: Record<string, string> = {}) {
  return app.request('/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
  })
}

async function parseRpc(r: Response): Promise<any> {
  const text = await r.text()
  const contentType = r.headers.get('content-type') ?? ''
  if (contentType.includes('text/event-stream')) {
    const data = text
      .split('\n')
      .filter((l) => l.startsWith('data: '))
      .map((l) => l.slice(6))
      .join('')
    return JSON.parse(data)
  }
  return JSON.parse(text)
}

async function callTool(name: string, args: any = {}): Promise<any> {
  const r = await mcpRequest('tools/call', { name, arguments: args })
  expect(r.status).toBe(200)
  const rpc = await parseRpc(r)
  expect(rpc.error).toBeUndefined()
  const result = rpc.result
  const payload = JSON.parse(result.content[0].text)
  return { payload, isError: result.isError === true }
}

beforeEach(async () => {
  tasksDir = mkdtempSync(join(tmpdir(), 'synapse-mcp-'))
  process.env.SYNAPSE_TASKS_DIR = tasksDir
  db = createDb(':memory:')
  app = createApp(db)
  const b = await json(await post('/api/boards', { name: 'A' }))
  boardId = b.id
  const cols = (await json(await app.request(`/api/boards/${boardId}`))).columns
  const card = await json(await post(`/api/boards/${boardId}/cards`, {
    title: 'Fix odds feed', columnId: cols[0].id, repo: 'excitingbuddha/synapse', branch: 'fix/odds',
    goal: 'Stop dropping ticks', context: 'Ticks vanish under load',
    acceptance_criteria: 'No dropped ticks', constraints: 'No new deps',
  }))
  cardId = card.id
  const w = await json(await post('/api/workers', { name: 'opencode-1', agent_type: 'opencode' }))
  workerId = w.id
})

afterEach(() => {
  delete process.env.SYNAPSE_TASKS_DIR
  delete process.env.SYNAPSE_MCP_TOKEN
  rmSync(tasksDir, { recursive: true, force: true })
})

describe('mcp endpoint', () => {
  it('lists all 21 tools', async () => {
    const r = await mcpRequest('tools/list')
    expect(r.status).toBe(200)
    const rpc = await parseRpc(r)
    const names = rpc.result.tools.map((t: any) => t.name).sort()
    expect(names).toEqual([
      'add_card_link', 'add_card_note', 'ask_question', 'claim_card', 'create_build_cards',
      'get_card', 'get_card_prompt', 'get_open_questions', 'get_opencode_task', 'get_plan_rollup',
      'get_questions', 'get_ready_cards', 'get_reviews', 'list_boards', 'list_cards', 'list_plan_cards',
      'mark_card_blocked', 'mark_card_done', 'register_worker', 'request_review', 'update_card_status',
    ])
  })

  it('list_boards returns boards', async () => {
    const { payload } = await callTool('list_boards')
    expect(payload).toEqual([{ id: boardId, name: 'A' }])
  })

  it('register_worker creates then reuses a worker by name', async () => {
    const first = await callTool('register_worker', { name: 'GPT Platform Engineer' })
    expect(first.isError).toBe(false)
    expect(first.payload.created).toBe(true)
    expect(first.payload.worker.id).toBeGreaterThan(0)

    const second = await callTool('register_worker', { name: 'GPT Platform Engineer' })
    expect(second.payload.created).toBe(false)
    expect(second.payload.worker.id).toBe(first.payload.worker.id)
  })

  it('register_worker errors on a blank name', async () => {
    const res = await callTool('register_worker', { name: '   ' })
    expect(res.isError).toBe(true)
  })

  it('register_worker works before any board or card exists (startup-first)', async () => {
    const freshDb = createDb(':memory:')
    const freshApp = createApp(freshDb)
    const freshCall = async (name: string, args: any = {}) => {
      const r = await freshApp.request('/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
      })
      const rpc = await parseRpc(r)
      const payload = JSON.parse(rpc.result.content[0].text)
      return { payload, isError: rpc.result.isError === true }
    }
    const init = await freshCall('register_worker', { name: 'Bootstrap Agent' })
    expect(init.isError).toBe(false)
    expect(init.payload.created).toBe(true)
    expect(init.payload.worker.id).toBe(1)
    expect(init.payload.worker.name).toBe('Bootstrap Agent')

    const again = await freshCall('register_worker', { name: 'Bootstrap Agent' })
    expect(again.payload.created).toBe(false)
    expect(again.payload.worker.id).toBe(1)
  })

  it('registered worker is immediately usable by claim_card', async () => {
    const r = await callTool('register_worker', { name: 'Claimer' })
    const wid = r.payload.worker.id
    const { payload } = await callTool('claim_card', { card_id: cardId, worker_id: wid })
    expect(payload.column).toBe('In Progress')
    expect(payload.worker.id).toBe(wid)
  })

  it('list_cards filters by column name', async () => {
    const { payload } = await callTool('list_cards', { board_id: boardId, column: 'backlog' })
    expect(payload).toHaveLength(1)
    expect(payload[0]).toMatchObject({
      id: cardId, title: 'Fix odds feed', column: 'Backlog',
      repo: 'excitingbuddha/synapse', prompt_status: 'live',
    })
    const empty = await callTool('list_cards', { board_id: boardId, column: 'Done' })
    expect(empty.payload).toEqual([])
  })

  it('get_card returns full card with links; unknown id errors', async () => {
    const { payload } = await callTool('get_card', { card_id: cardId })
    expect(payload.title).toBe('Fix odds feed')
    expect(payload.context).toBe('Ticks vanish under load')
    expect(payload.column).toBe('Backlog')
    expect(payload.links).toEqual([])
    const missing = await callTool('get_card', { card_id: 9999 })
    expect(missing.isError).toBe(true)
    expect(missing.payload.error).toContain('not found')
  })

  it('get_card_prompt returns live, frozen, stale', async () => {
    const live = await callTool('get_card_prompt', { card_id: cardId })
    expect(live.payload.status).toBe('live')
    expect(live.payload.rendered).toContain('Fix odds feed')
    await post(`/api/cards/${cardId}/prompt/freeze`)
    const frozen = await callTool('get_card_prompt', { card_id: cardId })
    expect(frozen.payload.status).toBe('frozen')
    await app.request(`/api/cards/${cardId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ goal: 'Changed goal' }),
    })
    const stale = await callTool('get_card_prompt', { card_id: cardId })
    expect(stale.payload.status).toBe('stale')
  })

  it('get_opencode_task before and after export', async () => {
    const before = await callTool('get_opencode_task', { card_id: cardId })
    expect(before.payload).toEqual({ exists: false })
    await post(`/api/cards/${cardId}/export/opencode`)
    const after = await callTool('get_opencode_task', { card_id: cardId })
    expect(after.payload.exists).toBe(true)
    expect(after.payload.path).toBe(join(tasksDir, `${cardId}-fix-odds-feed.md`))
    expect(after.payload.content).toContain('# Fix odds feed')
  })

  it('claim_card assigns worker and auto-moves Backlog -> In Progress', async () => {
    const { payload } = await callTool('claim_card', { card_id: cardId, worker_id: workerId })
    expect(payload.worker.id).toBe(workerId)
    expect(payload.column).toBe('In Progress')
  })

  it('claim_card does not move a card outside Backlog/Ready', async () => {
    await callTool('update_card_status', { card_id: cardId, column: 'Needs Review' })
    const { payload } = await callTool('claim_card', { card_id: cardId, worker_id: workerId })
    expect(payload.column).toBe('Needs Review')
    expect(payload.worker.id).toBe(workerId)
  })

  it('claim_card refuses reassignment without force, allows with force', async () => {
    await callTool('claim_card', { card_id: cardId, worker_id: workerId })
    const w2 = await json(await post('/api/workers', { name: 'opencode-2' }))
    const refused = await callTool('claim_card', { card_id: cardId, worker_id: w2.id })
    expect(refused.isError).toBe(true)
    expect(refused.payload.error).toContain('already claimed')
    const forced = await callTool('claim_card', { card_id: cardId, worker_id: w2.id, force: true })
    expect(forced.payload.worker.id).toBe(w2.id)
  })

  it('update_card_status moves to a named column; unknown column errors', async () => {
    const { payload } = await callTool('update_card_status', { card_id: cardId, column: 'Done' })
    expect(payload.column).toBe('Done')
    const bad = await callTool('update_card_status', { card_id: cardId, column: 'Nope' })
    expect(bad.isError).toBe(true)
    expect(bad.payload.error).toContain('not found')
  })

  it('add_card_note stores a note link', async () => {
    const { payload } = await callTool('add_card_note', { card_id: cardId, note: 'halfway done' })
    expect(payload.type).toBe('note')
    expect(payload.url).toBe('halfway done')
    const card = await callTool('get_card', { card_id: cardId })
    expect(card.payload.links).toHaveLength(1)
  })

  it('add_card_link inserts a typed link with next position', async () => {
    const first = await callTool('add_card_link', {
      card_id: cardId, label: 'PR', url: 'https://github.com/x/y/pull/1', type: 'pr',
    })
    expect(first.payload).toMatchObject({ label: 'PR', type: 'pr', position: 0 })
    const second = await callTool('add_card_link', {
      card_id: cardId, label: 'Doc', url: 'https://example.com',
    })
    expect(second.payload).toMatchObject({ label: 'Doc', type: null, position: 1 })
  })

  it('add_card_link sets card.pr_url when the link is a PR', async () => {
    await callTool('add_card_link', {
      card_id: cardId, label: 'PR', url: 'https://github.com/x/y/pull/7', type: 'pr',
    })
    const byType = await callTool('get_card', { card_id: cardId })
    expect(byType.payload.pr_url).toBe('https://github.com/x/y/pull/7')

    await callTool('add_card_link', {
      card_id: cardId, label: 'PR2', url: 'https://github.com/a/b/pull/99',
    })
    const byUrl = await callTool('get_card', { card_id: cardId })
    expect(byUrl.payload.pr_url).toBe('https://github.com/a/b/pull/99')

    await callTool('add_card_link', {
      card_id: cardId, label: 'Doc', url: 'https://example.com/spec',
    })
    const unchanged = await callTool('get_card', { card_id: cardId })
    expect(unchanged.payload.pr_url).toBe('https://github.com/a/b/pull/99')
  })

  it('mark_card_blocked moves to Blocked and records reason', async () => {
    const { payload } = await callTool('mark_card_blocked', { card_id: cardId, reason: 'missing creds' })
    expect(payload.column).toBe('Blocked')
    const note = payload.links.find((l: any) => l.type === 'note')
    expect(note.url).toBe('Blocked: missing creds')
  })

  it('mark_card_done moves to Done with optional summary', async () => {
    const { payload } = await callTool('mark_card_done', { card_id: cardId, summary: 'merged PR #1' })
    expect(payload.column).toBe('Done')
    const note = payload.links.find((l: any) => l.type === 'note')
    expect(note.url).toBe('Done: merged PR #1')
  })

  it('mark_card_done persists repo/branch/pr_url', async () => {
    const { payload } = await callTool('mark_card_done', {
      card_id: cardId, summary: 'shipped',
      repo: 'betikake/agent-ops', branch: 'feat/x', pr_url: 'https://github.com/betikake/agent-ops/pull/42',
    })
    expect(payload.column).toBe('Done')
    expect(payload.repo).toBe('betikake/agent-ops')
    expect(payload.branch).toBe('feat/x')
    expect(payload.pr_url).toBe('https://github.com/betikake/agent-ops/pull/42')
  })

  describe('agent questions', () => {
    it('ask_question creates an open question defaulting asked_by to worker name', async () => {
      await callTool('claim_card', { card_id: cardId, worker_id: workerId })
      const { payload } = await callTool('ask_question', {
        card_id: cardId,
        question: 'Which branch?',
        context: 'main or develop?',
      })
      expect(payload.question).toBe('Which branch?')
      expect(payload.status).toBe('open')
      expect(payload.context).toBe('main or develop?')
      expect(payload.asked_by).toBeTruthy()
    })

    it('get_open_questions returns only open questions', async () => {
      await callTool('ask_question', { card_id: cardId, question: 'Q1' })
      await callTool('ask_question', { card_id: cardId, question: 'Q2' })
      const { payload } = await callTool('get_open_questions', { card_id: cardId })
      expect(payload).toHaveLength(2)
      expect(payload.every((x: { status: string }) => x.status === 'open')).toBe(true)
    })

    it('get_questions buckets by status', async () => {
      await callTool('ask_question', { card_id: cardId, question: 'Q1' })
      const { payload } = await callTool('get_questions', { card_id: cardId })
      expect(payload).toHaveProperty('open')
      expect(payload).toHaveProperty('answered')
      expect(payload).toHaveProperty('dismissed')
      expect(payload.open.length).toBeGreaterThanOrEqual(1)
    })
  })

  describe('review requests', () => {
    it('request_review creates an open review defaulting asked_by to worker name', async () => {
      await callTool('claim_card', { card_id: cardId, worker_id: workerId })
      const { payload } = await callTool('request_review', {
        card_id: cardId,
        question: 'Please approve the migration plan',
        context: 'Adds two columns',
      })
      expect(payload.kind).toBe('review')
      expect(payload.status).toBe('open')
      expect(payload.resolution).toBeNull()
      expect(payload.asked_by).toBeTruthy()
    })

    it('get_reviews buckets reviews by status and excludes questions', async () => {
      await callTool('ask_question', { card_id: cardId, question: 'Plain question' })
      await callTool('request_review', { card_id: cardId, question: 'Review me' })
      const { payload } = await callTool('get_reviews', { card_id: cardId })
      expect(payload.open).toHaveLength(1)
      expect(payload.open[0].question).toBe('Review me')
      expect(payload.answered).toEqual([])
      expect(payload.dismissed).toEqual([])
    })

    it('get_questions and get_open_questions exclude reviews', async () => {
      await callTool('request_review', { card_id: cardId, question: 'Review me' })
      const open = await callTool('get_open_questions', { card_id: cardId })
      expect(open.payload).toEqual([])
      const grouped = await callTool('get_questions', { card_id: cardId })
      expect(grouped.payload.open).toEqual([])
    })

    it('get_reviews reflects a resolved review', async () => {
      const created = await callTool('request_review', { card_id: cardId, question: 'Approve?' })
      const r = await app.request(`/api/questions/${created.payload.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ resolution: 'approved', answer: 'LGTM', answered_by: 'human' }),
      })
      expect(r.status).toBe(200)
      const { payload } = await callTool('get_reviews', { card_id: cardId })
      expect(payload.open).toEqual([])
      expect(payload.answered).toHaveLength(1)
      expect(payload.answered[0]).toMatchObject({ resolution: 'approved', answer: 'LGTM' })
    })
  })

  it('enforces bearer token when SYNAPSE_MCP_TOKEN is set', async () => {
    process.env.SYNAPSE_MCP_TOKEN = 'sekret'
    const denied = await mcpRequest('tools/list')
    expect(denied.status).toBe(401)
    const wrong = await mcpRequest('tools/list', {}, { authorization: 'Bearer nope' })
    expect(wrong.status).toBe(401)
    const allowed = await mcpRequest('tools/list', {}, { authorization: 'Bearer sekret' })
    expect(allowed.status).toBe(200)
    const rpc = await parseRpc(allowed)
    expect(rpc.result.tools.length).toBe(21)
  })

  describe('ready-lane polling', () => {
    it('get_ready_cards lists unclaimed Ready cards and excludes others', async () => {
      await callTool('update_card_status', { card_id: cardId, column: 'Ready' })
      const { payload } = await callTool('get_ready_cards', { board_id: boardId })
      expect(payload.map((c: any) => c.id)).toEqual([cardId])
      expect(payload[0].column).toBe('Ready')
    })

    it('get_ready_cards excludes already claimed cards', async () => {
      await callTool('update_card_status', { card_id: cardId, column: 'Ready' })
      await callTool('claim_card', { card_id: cardId, worker_id: workerId })
      const { payload } = await callTool('get_ready_cards', { board_id: boardId })
      expect(payload).toEqual([])
    })

    it('get_ready_cards excludes Done and Blocked cards', async () => {
      const second = await json(await post(`/api/boards/${boardId}/cards`, {
        title: 'Blocked one', columnId: (await json(await app.request(`/api/boards/${boardId}`))).columns[0].id,
      }))
      await callTool('update_card_status', { card_id: cardId, column: 'Done' })
      await callTool('update_card_status', { card_id: second.id, column: 'Blocked' })
      const { payload } = await callTool('get_ready_cards', { board_id: boardId })
      expect(payload).toEqual([])
    })

    it('get_ready_cards returns empty when no Ready cards exist', async () => {
      const { payload } = await callTool('get_ready_cards', { board_id: boardId })
      expect(payload).toEqual([])
    })

    it('get_ready_cards errors on unknown board', async () => {
      const res = await callTool('get_ready_cards', { board_id: 9999 })
      expect(res.isError).toBe(true)
      expect(res.payload.error).toContain('not found')
    })

    it('a claimed Ready card moves to In Progress and a second claim is refused', async () => {
      await callTool('update_card_status', { card_id: cardId, column: 'Ready' })
      const first = await callTool('claim_card', { card_id: cardId, worker_id: workerId })
      expect(first.payload.column).toBe('In Progress')
      const w2 = await json(await post('/api/workers', { name: 'opencode-racer' }))
      const second = await callTool('claim_card', { card_id: cardId, worker_id: w2.id })
      expect(second.isError).toBe(true)
      expect(second.payload.error).toContain('already claimed')
    })
  })

  it('get_card and list_cards include card_type/plan_status/parent_card_id', async () => {
    const { payload } = await callTool('get_card', { card_id: cardId })
    expect(payload.card_type).toBe('build')
    expect(payload.plan_status).toBeNull()
    expect(payload.parent_card_id).toBeNull()
    expect(payload.parent).toBeNull()
    const list = await callTool('list_cards', { board_id: boardId })
    expect(list.payload[0]).toMatchObject({ card_type: 'build', plan_status: null, parent_card_id: null })
  })

  it('add_card_link rejects non-http url and directs to add_card_note', async () => {
    const bad = await callTool('add_card_link', { card_id: cardId, label: 'note', url: 'just some text' })
    expect(bad.isError).toBe(true)
    expect(bad.payload.error).toContain('add_card_note')
    const card = await callTool('get_card', { card_id: cardId })
    expect(card.payload.links).toHaveLength(0)
  })

  it('add_card_note stores plain text in url but as type note (not a link)', async () => {
    const { payload } = await callTool('add_card_note', { card_id: cardId, note: 'plain text context' })
    expect(payload.type).toBe('note')
    expect(payload.url).toBe('plain text context')
  })

  describe('plan / build lineage', () => {
    let planId: number
    beforeEach(async () => {
      const cols = (await json(await app.request(`/api/boards/${boardId}`))).columns
      const plan = await json(await post(`/api/boards/${boardId}/cards`, {
        title: 'Roadmap', columnId: cols[0].id, card_type: 'plan',
        repo: 'excitingbuddha/synapse', goal: 'Ship feature',
      }))
      planId = plan.id
    })

    it('get_card on a plan returns children and rollup', async () => {
      const before = await callTool('get_card', { card_id: planId })
      expect(before.payload.card_type).toBe('plan')
      expect(before.payload.children).toEqual([])
      expect(before.payload.rollup).toEqual({ total: 0, done: 0, remaining: 0 })
    })

    it('create_build_cards creates linked children and is idempotent', async () => {
      const created = await callTool('create_build_cards', {
        card_id: planId, tasks: [{ title: 'Task A' }, { title: 'Task B' }],
      })
      expect(created.payload.created).toHaveLength(2)
      expect(created.payload.created[0]).toMatchObject({ card_type: 'build', parent_card_id: planId })

      const again = await callTool('create_build_cards', {
        card_id: planId, tasks: [{ title: 'task a' }, { title: 'Task C' }],
      })
      expect(again.payload.created).toHaveLength(1)
      expect(again.payload.created[0].title).toBe('Task C')

      const rollup = await callTool('get_plan_rollup', { card_id: planId })
      expect(rollup.payload.rollup.total).toBe(3)
      expect(rollup.payload.rollup.done).toBe(0)
      expect(rollup.payload.children).toHaveLength(3)
    })

    it('build card get_card returns its parent plan', async () => {
      const created = await callTool('create_build_cards', { card_id: planId, tasks: [{ title: 'Child' }] })
      const childId = created.payload.created[0].id
      const child = await callTool('get_card', { card_id: childId })
      expect(child.payload.card_type).toBe('build')
      expect(child.payload.parent).toMatchObject({ id: planId, title: 'Roadmap' })
    })

    it('create_build_cards and get_plan_rollup error on a build card', async () => {
      const bad = await callTool('create_build_cards', { card_id: cardId, tasks: [{ title: 'X' }] })
      expect(bad.isError).toBe(true)
      expect(bad.payload.error).toContain('not a plan')
      const badRollup = await callTool('get_plan_rollup', { card_id: cardId })
      expect(badRollup.isError).toBe(true)
    })

    it('list_plan_cards returns only plan cards, filterable by plan_status', async () => {
      const all = await callTool('list_plan_cards', { board_id: boardId })
      expect(all.payload).toHaveLength(1)
      expect(all.payload[0]).toMatchObject({ id: planId, card_type: 'plan' })
      const planning = await callTool('list_plan_cards', { board_id: boardId, plan_status: 'planning' })
      expect(planning.payload).toHaveLength(1)
      const approved = await callTool('list_plan_cards', { board_id: boardId, plan_status: 'approved' })
      expect(approved.payload).toEqual([])
    })
  })
})
