import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { useRealtimeEvents } from '../realtime/useRealtime'
import { useToast } from './Toast'
import ConfirmDialog from './ConfirmDialog'
import TaskGenDialog from './TaskGenDialog'
import type { BoardDetail, CardDetail, CardQuestion, ExportResponse, PlanStatus, PromptResponse, ReviewResolution, Worker } from '../types'
import '../detail.css'

interface Props {
  cardId?: number
  createColumnId?: number
  board: BoardDetail
  workers: Worker[]
  onClose: () => void
  onCreated?: (cardId: number) => void
  onOpenCard?: (id: number) => void
}

const TEXT_FIELDS = [
  ['goal', 'Goal'], ['context', 'Context'], ['acceptance_criteria', 'Acceptance Criteria'],
  ['constraints', 'Constraints'], ['expected_output', 'Expected Output'], ['do_not_do', 'Do NOT'],
] as const

const isHttpUrl = (s: string) => /^https?:\/\//i.test(s.trim())

export default function CardDetailPanel({ cardId: cardIdProp, createColumnId, board, workers, onClose, onCreated, onOpenCard }: Props) {
  const isCreate = cardIdProp === undefined
  const [cardId, setCardId] = useState<number | undefined>(cardIdProp)
  const [card, setCard] = useState<CardDetail | null>(null)
  const [prompt, setPrompt] = useState<PromptResponse | null>(null)
  const [showPrompt, setShowPrompt] = useState(false)
  const [copied, setCopied] = useState(false)
  const [ticketCopied, setTicketCopied] = useState(false)
  const [exported, setExported] = useState<ExportResponse | null>(null)
  const [cmdCopied, setCmdCopied] = useState(false)
  const [confirm, setConfirm] = useState<{ message: string; onConfirm: () => void } | null>(null)
  const [addingLink, setAddingLink] = useState(false)
  const [genOpen, setGenOpen] = useState(false)
  const [linkLabel, setLinkLabel] = useState('')
  const [linkUrl, setLinkUrl] = useState('')
  const [answerDrafts, setAnswerDrafts] = useState<Record<number, string>>({})
  const [answeredBy, setAnsweredBy] = useState('')
  const toast = useToast()
  const titleRef = useRef<HTMLInputElement>(null)

  const reload = useCallback(async () => {
    if (cardId === undefined) return
    setCard(await api.cards.get(cardId))
    setPrompt(await api.prompt.get(cardId))
  }, [cardId])

  useEffect(() => { reload() }, [reload])

  useEffect(() => {
    if (isCreate || (card && titleRef.current && !titleRef.current.value)) titleRef.current?.focus()
  }, [isCreate, card])

  useRealtimeEvents((event) => {
    const p = event.payload as { cardId?: number; card?: { id?: number } }
    const eventCardId = p?.cardId ?? p?.card?.id
    if (cardId !== undefined && eventCardId === cardId) reload()
  })

  async function ensureCard(title: string): Promise<number> {
    const created = await api.cards.create(board.id, { title, columnId: createColumnId ?? board.columns[0]?.id ?? 0 })
    setCardId(created.id)
    onCreated?.(created.id)
    return created.id
  }

  async function save(field: string, value: string | number | null) {
    if (cardId === undefined) {
      if (field === 'title' && typeof value === 'string' && value.trim()) {
        await ensureCard(value.trim())
      }
      return
    }
    await api.cards.update(cardId, { [field]: value } as any)
    await reload()
  }

  async function freeze(force = false) {
    if (cardId === undefined) return
    try {
      await api.prompt.freeze(cardId, force)
    } catch {
      setConfirm({
        message: 'Prompt already frozen. Overwrite with a fresh render?',
        onConfirm: async () => { setConfirm(null); await api.prompt.freeze(cardId, true); await reload() },
      })
      return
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
    if (cardId === undefined) return
    const { ticket } = await api.prompt.ticket(cardId)
    await navigator.clipboard.writeText(ticket)
    setTicketCopied(true)
    setTimeout(() => setTicketCopied(false), 1500)
  }

  async function addLink(label: string, url: string) {
    if (cardId === undefined) return
    await api.links.create(cardId, { label, url })
    await reload()
  }

  const submitAnswer = (id: number) => {
    const answer = (answerDrafts[id] ?? '').trim()
    if (!answer) return
    api.questions
      .update(id, { answer, answered_by: answeredBy.trim() || undefined })
      .then(() => {
        setAnswerDrafts((d) => ({ ...d, [id]: '' }))
        reload()
      })
  }

  const setQuestionStatus = (id: number, status: 'open' | 'dismissed') => {
    api.questions.update(id, { status }).then(reload)
  }

  const resolveReview = (id: number, resolution: ReviewResolution) => {
    const feedback = (answerDrafts[id] ?? '').trim()
    api.questions
      .update(id, {
        resolution,
        answer: feedback || undefined,
        answered_by: answeredBy.trim() || undefined,
      })
      .then(() => {
        setAnswerDrafts((d) => ({ ...d, [id]: '' }))
        reload()
      })
  }

  async function exportToOpenCode(force = false) {
    if (cardId === undefined) return
    try {
      const res = await api.export.opencode(cardId, force)
      setExported(res)
      await reload()
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (msg.includes('already exists')) {
        setConfirm({
          message: 'Task file already exists. Overwrite it?',
          onConfirm: () => { setConfirm(null); exportToOpenCode(true) },
        })
      } else {
        toast.error(`Export failed: ${msg}`)
      }
    }
  }

  async function copyCommand() {
    if (!exported) return
    await navigator.clipboard.writeText(exported.command)
    setCmdCopied(true)
    setTimeout(() => setCmdCopied(false), 1500)
  }

  function deleteCard() {
    if (cardId === undefined) { onClose(); return }
    setConfirm({
      message: 'Delete this card? This cannot be undone.',
      onConfirm: async () => { await api.cards.remove(cardId!); onClose() },
    })
  }

  if (!isCreate && !card) return null

  return (
    <div className="panel-backdrop" onClick={onClose}>
      <aside className="panel" onClick={(e) => e.stopPropagation()}>
        <header>
          <input
            ref={titleRef}
            className="title-input"
            placeholder={isCreate && !card ? 'New card title…' : undefined}
            defaultValue={card?.title ?? ''}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !card && e.currentTarget.value.trim()) {
                e.preventDefault()
                save('title', e.currentTarget.value)
              }
            }}
            onBlur={(e) => e.target.value !== (card?.title ?? '') && save('title', e.target.value)}
          />
          <button className="ghost" onClick={onClose}>✕</button>
        </header>
        {card?.parent && (
          <div className="panel-breadcrumb">
            <button className="link-like" onClick={() => onOpenCard?.(card.parent!.id)}>← {card.parent.title}</button>
          </div>
        )}

        {!card ? (
          <div className="panel-body">
            <p className="muted create-hint">Type a title and press Enter to create the card. You can fill in details after.</p>
          </div>
        ) : (
        <div className="panel-body">
        <details className="drawer-section" open>
          <summary>Overview</summary>
          <div className="drawer-section-body">
            <div className="field-row">
              <label>Column
                <select
                  value={card.column_id}
                  onChange={(e) => api.cards.move(cardId!, Number(e.target.value), 0).then(reload)}
                >
                  {board.columns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
              <label>Priority
                <select value={card.priority} onChange={(e) => save('priority', e.target.value)}>
                  {['low', 'med', 'high', 'urgent'].map((p) => <option key={p}>{p}</option>)}
                </select>
              </label>
              {card.card_type === 'plan' && (
                <label>Plan Status
                  <select
                    value={card.plan_status ?? 'planning'}
                    onChange={(e) => save('plan_status', e.target.value as PlanStatus)}
                  >
                    {['planning', 'review', 'approved', 'archived'].map((s) => <option key={s}>{s}</option>)}
                  </select>
                </label>
              )}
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

        {(() => {
          const reviews = (card.questions ?? []).filter((q) => q.kind === 'review')
          if (reviews.length === 0) return null
          const resolutionLabel: Record<ReviewResolution, string> = {
            approved: 'Approved',
            rejected: 'Rejected',
            changes_requested: 'Changes requested',
          }
          return (
            <details className="drawer-section reviews" open>
              <summary>Review Requests ({reviews.length})</summary>
              <div className="drawer-section-body">
                <ul className="questions-list">
                  {reviews.map((q: CardQuestion) => (
                    <li key={q.id} className={`question review review-${q.status}`}>
                      <div className="question-text">{q.question}</div>
                      {q.context && <div className="question-context">{q.context}</div>}
                      <div className="question-meta">
                        <span className="chip">{q.status}</span>
                        {q.resolution && (
                          <span className={`chip resolution resolution-${q.resolution}`}>
                            {resolutionLabel[q.resolution]}
                          </span>
                        )}
                        {q.asked_by && <span>requested by {q.asked_by}</span>}
                        <span>{q.created_at}</span>
                      </div>
                      {q.status === 'open' ? (
                        <div className="question-answer-form">
                          <textarea
                            placeholder="Feedback (optional; recommended for Request changes)…"
                            value={answerDrafts[q.id] ?? ''}
                            onChange={(e) =>
                              setAnswerDrafts((d) => ({ ...d, [q.id]: e.target.value }))
                            }
                          />
                          <div className="question-actions">
                            <button onClick={() => resolveReview(q.id, 'approved')}>Approve</button>
                            <button
                              className="ghost"
                              onClick={() => resolveReview(q.id, 'changes_requested')}
                            >
                              Request changes
                            </button>
                            <button className="ghost" onClick={() => resolveReview(q.id, 'rejected')}>
                              Reject
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="question-answered">
                          {q.answer && <div className="question-answer">{q.answer}</div>}
                          {q.answered_by && (
                            <div className="question-meta">resolved by {q.answered_by}</div>
                          )}
                          <button className="ghost" onClick={() => setQuestionStatus(q.id, 'open')}>
                            Reopen
                          </button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
                <input
                  className="answered-by"
                  placeholder="Your name (optional)"
                  value={answeredBy}
                  onChange={(e) => setAnsweredBy(e.target.value)}
                />
              </div>
            </details>
          )
        })()}

        <details className="drawer-section questions" open>
          <summary>
            Agent Questions ({(card.questions ?? []).filter((q) => q.kind !== 'review').length})
          </summary>
          <div className="drawer-section-body">
            <ul className="questions-list">
              {(card.questions ?? []).filter((q) => q.kind !== 'review').map((q) => (
                <li key={q.id} className={`question question-${q.status}`}>
                  <div className="question-text">{q.question}</div>
                  {q.context && <div className="question-context">{q.context}</div>}
                  <div className="question-meta">
                    <span className="chip">{q.status}</span>
                    {q.asked_by && <span>asked by {q.asked_by}</span>}
                    <span>{q.created_at}</span>
                  </div>
                  {q.status === 'open' ? (
                    <div className="question-answer-form">
                      <textarea
                        placeholder="Answer…"
                        value={answerDrafts[q.id] ?? ''}
                        onChange={(e) =>
                          setAnswerDrafts((d) => ({ ...d, [q.id]: e.target.value }))
                        }
                      />
                      <div className="question-actions">
                        <button onClick={() => submitAnswer(q.id)}>Answer</button>
                        <button className="ghost" onClick={() => setQuestionStatus(q.id, 'dismissed')}>
                          Dismiss
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="question-answered">
                      {q.answer && <div className="question-answer">{q.answer}</div>}
                      {q.answered_by && <div className="question-meta">answered by {q.answered_by}</div>}
                      <button className="ghost" onClick={() => setQuestionStatus(q.id, 'open')}>
                        Reopen
                      </button>
                    </div>
                  )}
                </li>
              ))}
              {(card.questions ?? []).filter((q) => q.kind !== 'review').length === 0 && (
                <li className="empty">No questions yet.</li>
              )}
            </ul>
            <input
              className="answered-by"
              placeholder="Your name (optional)"
              value={answeredBy}
              onChange={(e) => setAnsweredBy(e.target.value)}
            />
          </div>
        </details>

        <details className="drawer-section links" open>
          <summary>Links &amp; Notes ({card.links.length})</summary>
          <div className="drawer-section-body">
            <ul>
              {card.links.map((l) => (
                <li key={l.id}>
                  {l.type === 'note' ? (
                    <span className="note-text">{l.url}</span>
                  ) : isHttpUrl(l.url) ? (
                    <a href={l.url} target="_blank" rel="noreferrer">{l.label}</a>
                  ) : (
                    <span className="note-text">{l.label}</span>
                  )}
                  {l.type && <span className="chip">{l.type}</span>}
                  <button className="ghost" onClick={() => api.links.remove(l.id).then(reload)}>×</button>
                </li>
              ))}
            </ul>
            {addingLink ? (
              <form
                className="link-form"
                onSubmit={async (e) => {
                  e.preventDefault()
                  if (!linkLabel.trim() || !linkUrl.trim()) return
                  await addLink(linkLabel.trim(), linkUrl.trim())
                  setLinkLabel(''); setLinkUrl(''); setAddingLink(false)
                }}
              >
                <input
                  placeholder="Label"
                  value={linkLabel}
                  onChange={(e) => setLinkLabel(e.target.value)}
                  autoFocus
                />
                <input
                  placeholder="https://…"
                  type="url"
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                />
                <div className="section-actions">
                  <button type="submit" disabled={!linkLabel.trim() || !linkUrl.trim()}>Add</button>
                  <button type="button" onClick={() => { setAddingLink(false); setLinkLabel(''); setLinkUrl('') }}>Cancel</button>
                </div>
              </form>
            ) : (
              <div className="section-actions">
                <button onClick={() => setAddingLink(true)}>+ Add link</button>
              </div>
            )}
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
                  <button onClick={() => api.prompt.unfreeze(cardId!).then(reload)}>Unfreeze</button>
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
                    api.prompt.update(cardId!, e.target.value).then(reload)
                  }
                />
              )
            )}
            {prompt?.status === 'stale' && (
              <p className="stale-note">Card or template changed since freeze. Regenerate to refresh, or keep the frozen text.</p>
            )}
          </div>
        </details>

        {card.card_type === 'plan' && (
          <details className="drawer-section" open>
            <summary>Tasks</summary>
            <div className="drawer-section-body">
              <div className="task-gen-row">
                <button onClick={() => setGenOpen(true)}>Generate Tasks</button>
              </div>
              {card.children?.map((ch) => (
                <div className="child-row" key={ch.id}>
                  <span>{ch.done ? '✓' : '○'}</span>
                  <button className="link-like" onClick={() => onOpenCard?.(ch.id)}>{ch.title}</button>
                </div>
              ))}
            </div>
          </details>
        )}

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
        )}

        {card && (
          <footer>
            <span className="muted">Updated {card.updated_at}</span>
            <button className="danger" onClick={deleteCard}>Delete card</button>
          </footer>
        )}
        {genOpen && card && card.card_type === 'plan' && (
          <TaskGenDialog
            card={card}
            onClose={() => setGenOpen(false)}
            onGenerate={async (titles) => {
              try {
                await api.cards.convert(card.id, titles.map((title) => ({ title })))
                setGenOpen(false)
                await reload()
                toast.success('Tasks created')
              } catch (e) {
                const msg = e instanceof Error ? e.message : String(e)
                toast.error(`Task generation failed: ${msg}`)
              }
            }}
          />
        )}
        {confirm && (
          <ConfirmDialog
            message={confirm.message}
            danger
            onConfirm={confirm.onConfirm}
            onCancel={() => setConfirm(null)}
          />
        )}
      </aside>
    </div>
  )
}
