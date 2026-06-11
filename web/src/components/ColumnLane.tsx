import { useDroppable } from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { api } from '../api'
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

  async function rename() {
    const name = window.prompt('Column name?', column.name)
    if (!name || name === column.name) return
    await api.columns.update(column.id, { name })
    onColumnsChanged()
  }

  async function remove() {
    if (!window.confirm(`Delete column "${column.name}"?`)) return
    try {
      await api.columns.remove(column.id)
      onColumnsChanged()
    } catch (e) {
      window.alert((e as Error).message)
    }
  }

  return (
    <div className="column" data-status={column.name.toLowerCase()} ref={setNodeRef}>
      <header>
        <h2 onDoubleClick={rename}>{column.name}</h2>
        <span className="count">{cards.length}</span>
        <button className="ghost" onClick={remove} title="Delete column">×</button>
      </header>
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
