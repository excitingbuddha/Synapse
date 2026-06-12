import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import {
  DndContext, DragOverlay, PointerSensor, useSensor, useSensors,
  type DragEndEvent, type DragStartEvent,
} from '@dnd-kit/core'
import { api } from '../api'
import { useRealtimeEvents } from '../realtime/useRealtime'
import type { BoardDetail, Card, PlanStatus, Worker } from '../types'
import ColumnLane from './ColumnLane'
import CardItem from './CardItem'
import CardDetailPanel from './CardDetailPanel'
import ImportPromptDialog from './ImportPromptDialog'
import '../board.css'

const PLAN_LANES: { key: PlanStatus; label: string }[] = [
  { key: 'planning', label: 'Planning' },
  { key: 'review', label: 'Review' },
  { key: 'approved', label: 'Approved' },
  { key: 'archived', label: 'Archived' },
]

export default function BoardPage() {
  const { boardId } = useParams()
  const id = Number(boardId)
  const [board, setBoard] = useState<BoardDetail | null>(null)
  const [cards, setCards] = useState<Card[]>([])
  const [workers, setWorkers] = useState<Worker[]>([])
  const [activeCard, setActiveCard] = useState<Card | null>(null)
  const [openCardId, setOpenCardId] = useState<number | null>(null)
  const [searchParams, setSearchParams] = useSearchParams()
  const [createColumnId, setCreateColumnId] = useState<number | null>(null)
  const [importing, setImporting] = useState(false)
  const [view, setView] = useState<'build' | 'plan'>('build')
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }))

  const reload = useCallback(() => {
    api.boards.get(id).then(setBoard)
    api.cards.list(id).then(setCards)
    api.workers.list().then(setWorkers)
  }, [id])

  useEffect(() => { reload() }, [reload])

  useEffect(() => {
    const cardParam = searchParams.get('card')
    if (cardParam) {
      const cardId = Number(cardParam)
      if (Number.isFinite(cardId)) setOpenCardId(cardId)
      setSearchParams({}, { replace: true })
    }
  }, [searchParams, setSearchParams])

  const reloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => {
    if (reloadTimer.current) clearTimeout(reloadTimer.current)
  }, [])

  useRealtimeEvents((event) => {
    const boardId = event.payload?.boardId
    if (event.type === 'WorkerUpdated' || boardId === id) {
      if (reloadTimer.current) return
      reloadTimer.current = setTimeout(() => {
        reloadTimer.current = null
        reload()
      }, 150)
    }
  })

  function onDragStart(e: DragStartEvent) {
    setActiveCard(cards.find((c) => c.id === e.active.id) ?? null)
  }

  async function onDragEnd(e: DragEndEvent) {
    setActiveCard(null)
    const { active, over } = e
    if (!over) return
    const card = cards.find((c) => c.id === active.id)
    if (!card) return

    let targetColumnId: number
    let targetPosition: number
    if (String(over.id).startsWith('col-')) {
      targetColumnId = Number(String(over.id).slice(4))
      targetPosition = cards.filter((c) => c.column_id === targetColumnId && c.id !== card.id).length
    } else {
      const overCard = cards.find((c) => c.id === over.id)
      if (!overCard || overCard.id === card.id) return
      targetColumnId = overCard.column_id
      targetPosition = overCard.position
    }

    const prev = cards
    setCards((cs) => {
      const without = cs.filter((c) => c.id !== card.id)
      const moved = { ...card, column_id: targetColumnId, position: targetPosition - 0.5 }
      return [...without, moved].sort((a, b) =>
        a.column_id - b.column_id || a.position - b.position)
    })
    try {
      await api.cards.move(card.id, targetColumnId, targetPosition)
      setCards(await api.cards.list(id))
    } catch {
      setCards(prev)
    }
  }

  if (!board) return null

  const columnByName = (name: string) =>
    board.columns.find((c) => c.name.toLowerCase() === name)
  const doneCol = columnByName('done')
  const blockedCol = columnByName('blocked')
  const today = new Date().toISOString().slice(0, 10)
  const metrics = {
    active: cards.filter((c) => c.column_id !== doneCol?.id).length,
    blocked: blockedCol ? cards.filter((c) => c.column_id === blockedCol.id).length : 0,
    workersOnline: workers.filter((w) => w.active === 1).length,
    doneToday: doneCol
      ? cards.filter((c) => c.column_id === doneCol.id && c.updated_at.slice(0, 10) === today).length
      : 0,
  }

  return (
    <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd}>
      <div className="board-page">
      <div className="board-toolbar">
        <div className="metrics">
          <div className="metric-tile">
            <span className="metric-label">Active Cards</span>
            <span className="metric-value blue">{metrics.active}</span>
          </div>
          <div className="metric-tile">
            <span className="metric-label">Blocked</span>
            <span className={`metric-value ${metrics.blocked > 0 ? 'red' : ''}`}>{metrics.blocked}</span>
          </div>
          <div className="metric-tile">
            <span className="metric-label">Workers Online</span>
            <span className="metric-value teal">{metrics.workersOnline}</span>
          </div>
          <div className="metric-tile">
            <span className="metric-label">Completed Today</span>
            <span className="metric-value green">{metrics.doneToday}</span>
          </div>
        </div>
        <div className="view-toggle" role="group" aria-label="View">
          <button
            type="button"
            aria-pressed={view === 'build'}
            onClick={() => setView('build')}
          >Build</button>
          <button
            type="button"
            aria-pressed={view === 'plan'}
            onClick={() => setView('plan')}
          >Plan</button>
        </div>
        <button className="import-btn" onClick={() => setImporting(true)}>Import Prompt</button>
      </div>
      {view === 'build' ? (
        <div className="board">
          {board.columns.map((col) => (
            <ColumnLane
              key={col.id}
              column={col}
              cards={cards.filter((c) => c.column_id === col.id && (c.card_type ?? 'build') === 'build')}
              workers={workers}
              onAddCard={() => setCreateColumnId(col.id)}
              onOpenCard={setOpenCardId}
              onColumnsChanged={reload}
            />
          ))}
          <AddColumn onAdd={async (name) => { await api.columns.create(id, name); reload() }} />
        </div>
      ) : (
        <div className="board">
          {PLAN_LANES.map((lane) => (
            <div className="column plan-lane" data-status={lane.key} key={lane.key}>
              <header>
                <h2>{lane.label}</h2>
                <span className="count">
                  {cards.filter((c) => c.card_type === 'plan' && (c.plan_status ?? 'planning') === lane.key).length}
                </span>
              </header>
              <div className="cards">
                {cards
                  .filter((c) => c.card_type === 'plan' && (c.plan_status ?? 'planning') === lane.key)
                  .map((plan) => {
                    const children = cards.filter((c) => c.parent_card_id === plan.id)
                    const total = children.length
                    const done = doneCol
                      ? children.filter((c) => c.column_id === doneCol.id).length
                      : 0
                    const pct = total > 0 ? Math.round((done / total) * 100) : 0
                    return (
                      <div className="plan-card" key={plan.id} onClick={() => setOpenCardId(plan.id)}>
                        <div className="card-title">{plan.title}</div>
                        <div className="card-meta">
                          <span className="repo">{done}/{total}</span>
                          {total > 0 && done === total && (
                            <span className="ready-badge">🟢 Ready To Close</span>
                          )}
                        </div>
                        <div className="rollup-bar">
                          <div className="rollup-fill" style={{ width: `${pct}%` }} />
                        </div>
                        <select
                          value={plan.plan_status ?? 'planning'}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            e.stopPropagation()
                            api.cards.update(plan.id, { plan_status: e.target.value as PlanStatus }).then(reload)
                          }}
                        >
                          {PLAN_LANES.map((l) => <option key={l.key} value={l.key}>{l.label}</option>)}
                        </select>
                      </div>
                    )
                  })}
              </div>
              {lane.key === 'planning' && (
                <NewPlan
                  onAdd={async (title) => {
                    const created = await api.cards.create(id, {
                      title,
                      columnId: board.columns[0].id,
                      card_type: 'plan',
                    })
                    reload()
                    setOpenCardId(created.id)
                  }}
                />
              )}
            </div>
          ))}
        </div>
      )}
      </div>
      <DragOverlay>
        {activeCard && <CardItem card={activeCard} workers={workers} overlay />}
      </DragOverlay>
      {importing && (
        <ImportPromptDialog
          board={board}
          workers={workers}
          onClose={() => setImporting(false)}
          onCreated={(card) => {
            setImporting(false)
            reload()
            setOpenCardId(card.id)
          }}
        />
      )}
      {openCardId !== null && (
        <CardDetailPanel
          cardId={openCardId}
          board={board}
          workers={workers}
          onOpenCard={setOpenCardId}
          onClose={() => { setOpenCardId(null); reload() }}
        />
      )}
      {createColumnId !== null && (
        <CardDetailPanel
          createColumnId={createColumnId}
          board={board}
          workers={workers}
          onOpenCard={setOpenCardId}
          onCreated={() => reload()}
          onClose={() => { setCreateColumnId(null); reload() }}
        />
      )}
    </DndContext>
  )
}

function NewPlan({ onAdd }: { onAdd: (title: string) => Promise<void> }) {
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState('')

  if (!editing) {
    return (
      <button className="add-card" onClick={() => setEditing(true)}>+ New plan</button>
    )
  }
  return (
    <form
      className="add-column-form"
      onSubmit={async (e) => {
        e.preventDefault()
        if (!title.trim()) return
        await onAdd(title.trim())
        setTitle('')
        setEditing(false)
      }}
    >
      <input
        autoFocus
        placeholder="Plan title"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') { setEditing(false); setTitle('') } }}
        onBlur={() => { if (!title.trim()) { setEditing(false); setTitle('') } }}
      />
      <button type="submit" disabled={!title.trim()}>Create</button>
    </form>
  )
}

function AddColumn({ onAdd }: { onAdd: (name: string) => Promise<void> }) {
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState('')

  if (!editing) {
    return (
      <button className="add-column" onClick={() => setEditing(true)}>+ Add column</button>
    )
  }
  return (
    <form
      className="add-column-form"
      onSubmit={async (e) => {
        e.preventDefault()
        if (!name.trim()) return
        await onAdd(name.trim())
        setName('')
        setEditing(false)
      }}
    >
      <input
        autoFocus
        placeholder="Column name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') { setEditing(false); setName('') } }}
        onBlur={() => { if (!name.trim()) { setEditing(false); setName('') } }}
      />
      <button type="submit" disabled={!name.trim()}>Add</button>
    </form>
  )
}
