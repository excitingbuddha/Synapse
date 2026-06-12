import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import {
  DndContext, DragOverlay, PointerSensor, useSensor, useSensors,
  type DragEndEvent, type DragStartEvent,
} from '@dnd-kit/core'
import { api } from '../api'
import { useRealtimeEvents } from '../realtime/useRealtime'
import type { BoardDetail, Card, Worker } from '../types'
import ColumnLane from './ColumnLane'
import CardItem from './CardItem'
import CardDetailPanel from './CardDetailPanel'
import ImportPromptDialog from './ImportPromptDialog'
import '../board.css'

export default function BoardPage() {
  const { boardId } = useParams()
  const id = Number(boardId)
  const [board, setBoard] = useState<BoardDetail | null>(null)
  const [cards, setCards] = useState<Card[]>([])
  const [workers, setWorkers] = useState<Worker[]>([])
  const [activeCard, setActiveCard] = useState<Card | null>(null)
  const [openCardId, setOpenCardId] = useState<number | null>(null)
  const [importing, setImporting] = useState(false)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }))

  const reload = useCallback(() => {
    api.boards.get(id).then(setBoard)
    api.cards.list(id).then(setCards)
    api.workers.list().then(setWorkers)
  }, [id])

  useEffect(() => { reload() }, [reload])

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

  async function addCard(columnId: number) {
    const title = window.prompt('Card title?')
    if (!title) return
    await api.cards.create(id, { title, columnId })
    setCards(await api.cards.list(id))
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
        <button className="import-btn" onClick={() => setImporting(true)}>Import Prompt</button>
      </div>
      <div className="board">
        {board.columns.map((col) => (
          <ColumnLane
            key={col.id}
            column={col}
            cards={cards.filter((c) => c.column_id === col.id)}
            workers={workers}
            onAddCard={() => addCard(col.id)}
            onOpenCard={setOpenCardId}
            onColumnsChanged={reload}
          />
        ))}
        <button
          className="add-column"
          onClick={async () => {
            const name = window.prompt('Column name?')
            if (!name) return
            await api.columns.create(id, name)
            reload()
          }}
        >
          + Add column
        </button>
      </div>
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
          onClose={() => { setOpenCardId(null); reload() }}
        />
      )}
    </DndContext>
  )
}
