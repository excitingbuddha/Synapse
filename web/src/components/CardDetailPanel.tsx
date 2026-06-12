import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { useRealtimeEvents } from '../realtime/useRealtime'
import type { BoardDetail, CardDetail, ExportResponse, PromptResponse, Worker } from '../types'
import '../detail.css'

interface Props {
  cardId: number
  board: BoardDetail
  workers: Worker[]
  onClose: () => void
}

const TEXT_FIELDS = [
  ['goal', 'Goal'], ['context', 'Context'], ['acceptance_criteria', 'Acceptance Criteria'],
  ['constraints', 'Constraints'], ['expected_output', 'Expected Output'], ['do_not_do', 'Do NOT'],
] as const

export default function CardDetailPanel({ cardId, board, workers, onClose }: Props) {
  const [card, setCard] = useState<CardDetail | null>(null)
  const [prompt, setPrompt] = useState<PromptResponse | null>(null)
  const [showPrompt, setShowPrompt] = useState(false)
  const [copied, setCopied] = useState(false)
  const [ticketCopied, setTicketCopied] = useState(false)
  const [exported, setExported] = useState<ExportResponse | null>(null)
  const [cmdCopied, setCmdCopied] = useState(false)

  const reload = useCallback(async () => {
    setCard(await api.cards.get(cardId))
    setPrompt(await api.prompt.get(cardId))
  }, [cardId])

  useEffect(() => { reload() }, [reload])

  useRealtimeEvents((event) => {
    const p = event.payload as { cardId?: number; card?: { id?: number } }
    const eventCardId = p?.cardId ?? p?.card?.id
    if (eventCardId === cardId) reload()
  })

  async function save(field: string, value: string | number | null) {
    await api.cards.update(cardId, { [field]: value } as any)
    await reload()
  }

  async function freeze(force = false) {
    try {
      await api.prompt.freeze(cardId, force)
    } catch {
      if (window.confirm('Prompt already frozen. Overwrite with a fresh render?')) {
        await api.prompt.freeze(cardId, true)
      }
    }
    await reload()
  }

  async function copyPrompt() {
    if (!prompt) return
    await navigator.clipboard.writeText(prompt.rendered)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  async function copyTicket() {
    const { ticket } = await api.prompt.ticket(cardId)
    await navigator.clipboard.writeText(ticket)
    setTicketCopied(true)
    setTimeout(() => setTicketCopied(false), 1500)
  }

  async function addLink() {
    const label = window.prompt('Link label?')
    if (!label) return
    const url = window.prompt('URL?')
    if (!url) return
    await api.links.create(cardId, { label, url })
    await reload()
  }

  async function exportToOpenCode(force = false) {
    try {
      const res = await api.export.opencode(cardId, force)
      setExported(res)
      await reload()
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (msg.includes('already exists')) {
        if (window.confirm('Task file already exists. Overwrite it?')) {
          await exportToOpenCode(true)
        }
      } else {
        window.alert(`Export failed: ${msg}`)
      }
    }
  }

  async function copyCommand() {
    if (!exported) return
    await navigator.clipboard.writeText(exported.command)
    setCmdCopied(true)
    setTimeout(() => setCmdCopied(false), 1500)
  }

  async function deleteCard() {
    if (!window.confirm('Delete this card?')) return
    await api.cards.remove(cardId)
    onClose()
  }

  if (!card) return null

  return (
    <div className="panel-backdrop" onClick={onClose}>
      <aside className="panel" onClick={(e) => e.stopPropagation()}>
        <header>
          <input
            className="title-input"
            defaultValue={card.title}
            onBlur={(e) => e.target.value !== card.title && save('title', e.target.value)}
          />
          <button className="ghost" onClick={onClose}>✕</button>
        </header>

        <div className="panel-body">
        <details className="drawer-section" open>
          <summary>Overview</summary>
          <div className="drawer-section-body">
            <div className="field-row">
              <label>Column
                <select
                  value={card.column_id}
                  onChange={(e) => api.cards.move(cardId, Number(e.target.value), 0).then(reload)}
                >
                  {board.columns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
              <label>Priority
                <select value={card.priority} onChange={(e) => save('priority', e.target.value)}>
                  {['low', 'med', 'high', 'urgent'].map((p) => <option key={p}>{p}</option>)}
                </select>
              </label>
              <label>Worker
                <select
                  value={card.worker_id ?? ''}
                  onChange={(e) => save('worker_id', e.target.value ? Number(e.target.value) : null)}
                >
                  <option value="">—</option>
                  {workers.filter((w) => w.active === 1).map((w) => (
                    <option key={w.id} value={w.id}>{w.name}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="field-row">
              <label>Repo
                <input defaultValue={card.repo}
                  onBlur={(e) => e.target.value !== card.repo && save('repo', e.target.value)} />
              </label>
              <label>Branch
                <input defaultValue={card.branch}
                  onBlur={(e) => e.target.value !== card.branch && save('branch', e.target.value)} />
              </label>
            </div>
            <label className="field">PR URL
              <input defaultValue={card.pr_url}
                onBlur={(e) => e.target.value !== card.pr_url && save('pr_url', e.target.value)} />
            </label>
          </div>
        </details>

        <details className="drawer-section" open>
          <summary>Task Brief</summary>
          <div className="drawer-section-body">
            {TEXT_FIELDS.map(([field, label]) => (
              <label className="field" key={field}>{label}
                <textarea
                  defaultValue={card[field]}
                  rows={3}
                  onBlur={(e) => e.target.value !== card[field] && save(field, e.target.value)}
                />
              </label>
            ))}
          </div>
        </details>

        <details className="drawer-section links" open>
          <summary>Links &amp; Notes ({card.links.length})</summary>
          <div className="drawer-section-body">
            <ul>
              {card.links.map((l) => (
                <li key={l.id}>
                  <a href={l.url} target="_blank" rel="noreferrer">{l.label}</a>
                  {l.type && <span className="chip">{l.type}</span>}
                  <button className="ghost" onClick={() => api.links.remove(l.id).then(reload)}>×</button>
                </li>
              ))}
            </ul>
            <div className="section-actions">
              <button onClick={addLink}>+ Add link</button>
            </div>
          </div>
        </details>

        <details className="drawer-section prompt" open>
          <summary>
            Prompt
            {prompt && <span className={`badge prompt-${prompt.status}`}>{prompt.status}</span>}
          </summary>
          <div className="drawer-section-body">
            <div className="prompt-actions">
              <button onClick={() => setShowPrompt(!showPrompt)}>
                {showPrompt ? 'Hide' : 'Generate Preview'}
              </button>
              {prompt?.status === 'live' && <button onClick={() => freeze()}>Freeze</button>}
              {prompt && prompt.status !== 'live' && (
                <>
                  <button onClick={() => freeze(true)}>Regenerate</button>
                  <button onClick={() => api.prompt.unfreeze(cardId).then(reload)}>Unfreeze</button>
                </>
              )}
              <button onClick={copyPrompt}>{copied ? 'Copied!' : 'Copy'}</button>
              <button onClick={copyTicket}>{ticketCopied ? 'Copied!' : 'Copy Ticket'}</button>
            </div>
            {showPrompt && prompt && (
              prompt.status === 'live' ? (
                <pre className="prompt-preview">{prompt.rendered}</pre>
              ) : (
                <textarea
                  className="prompt-editor"
                  defaultValue={prompt.rendered}
                  rows={16}
                  onBlur={(e) =>
                    e.target.value !== prompt.rendered &&
                    api.prompt.update(cardId, e.target.value).then(reload)
                  }
                />
              )
            )}
            {prompt?.status === 'stale' && (
              <p className="stale-note">Card or template changed since freeze. Regenerate to refresh, or keep the frozen text.</p>
            )}
          </div>
        </details>

        <details className="drawer-section" open>
          <summary>OpenCode Export</summary>
          <div className="drawer-section-body">
            <div className="section-actions">
              <button onClick={() => exportToOpenCode()}>Export to OpenCode</button>
            </div>
            {exported && (
              <div className="export-result">
                <p className="muted">Task file written to <code>{exported.path}</code></p>
                <p>Run OpenCode in the repo, then use the generated task file:</p>
                <pre className="export-command">{exported.command}</pre>
                <button onClick={copyCommand}>{cmdCopied ? 'Copied!' : 'Copy command'}</button>
              </div>
            )}
          </div>
        </details>
        </div>

        <footer>
          <span className="muted">Updated {card.updated_at}</span>
          <button className="danger" onClick={deleteCard}>Delete card</button>
        </footer>
      </aside>
    </div>
  )
}
