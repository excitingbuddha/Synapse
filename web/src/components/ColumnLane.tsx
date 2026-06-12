import { useState } from 'react'
import { useDroppable } from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { api } from '../api'
import { useToast } from './Toast'
import ConfirmDialog from './ConfirmDialog'
import type { Card, Column, Worker } from '../types'
import CardItem from './CardItem'

interface Props {
  column: Column
  cards: Card[]
  workers: Worker[]
  onAddCard: () => void
  onOpenCard: (id: number) => void
  onColumnsChanged: () => void
}

export default function ColumnLane({ column, cards, workers, onAddCard, onOpenCard, onColumnsChanged }: Props) {
  const { setNodeRef } = useDroppable({ id: `col-${column.id}` })
  const [renaming, setRenaming] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const toast = useToast()

  async function rename(name: string) {
    setRenaming(false)
    if (!name.trim() || name === column.name) return
    await api.columns.update(column.id, { name: name.trim() })
    onColumnsChanged()
  }

  async function remove() {
    setConfirming(false)
    try {
      await api.columns.remove(column.id)
      onColumnsChanged()
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  return (
    <div className="column" data-status={column.name.toLowerCase()} ref={setNodeRef}>
      <header>
        {renaming ? (
          <input
            className="column-rename"
            autoFocus
            defaultValue={column.name}
            onKeyDown={(e) => {
              if (e.key === 'Enter') rename(e.currentTarget.value)
              if (e.key === 'Escape') setRenaming(false)
            }}
            onBlur={(e) => rename(e.target.value)}
          />
        ) : (
          <h2 onDoubleClick={() => setRenaming(true)} title="Double-click to rename">{column.name}</h2>
        )}
        <span className="count">{cards.length}</span>
        <button className="ghost" onClick={() => setConfirming(true)} title="Delete column">×</button>
      </header>
      {confirming && (
        <ConfirmDialog
          title="Delete column"
          message={`Delete column "${column.name}"? Cards in it must be moved first.`}
          confirmLabel="Delete"
          danger
          onConfirm={remove}
          onCancel={() => setConfirming(false)}
        />
      )}
      <SortableContext items={cards.map((c) => c.id)} strategy={verticalListSortingStrategy}>
        <div className="cards">
          {cards.map((card) => (
            <CardItem key={card.id} card={card} workers={workers} onOpen={() => onOpenCard(card.id)} />
          ))}
        </div>
      </SortableContext>
      <button className="add-card" onClick={onAddCard}>+ Add card</button>
    </div>
  )
}
