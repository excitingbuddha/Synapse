import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import type { Card, Worker } from '../types'

interface Props {
  card: Card
  workers: Worker[]
  onOpen?: () => void
  overlay?: boolean
}

export default function CardItem({ card, workers, onOpen, overlay }: Props) {
  const sortable = useSortable({ id: card.id, disabled: overlay })
  const worker = workers.find((w) => w.id === card.worker_id)
  const promptDot = card.prompt_frozen === null ? 'live' : 'frozen'

  const style = overlay ? undefined : {
    transform: CSS.Transform.toString(sortable.transform),
    transition: sortable.transition,
    opacity: sortable.isDragging ? 0.4 : 1,
  }

  return (
    <div
      className={`card priority-${card.priority}`}
      ref={overlay ? undefined : sortable.setNodeRef}
      style={style}
      {...(overlay ? {} : { ...sortable.attributes, ...sortable.listeners })}
      onClick={onOpen}
    >
      <div className="card-title">{card.title}</div>
      <div className="card-meta">
        {card.repo && <span className="repo">{card.repo}</span>}
        <span className={`badge ${card.priority}`}>{card.priority}</span>
        {worker && <span className="chip">{worker.name}</span>}
        <span className={`dot ${promptDot}`} title={`prompt: ${promptDot}`} />
      </div>
    </div>
  )
}
