import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import type { Card, Worker } from '../types'

interface Props {
  card: Card
  workers: Worker[]
  onOpen?: () => void
  overlay?: boolean
}

function agentClass(agentType: string): string {
  const t = agentType.toLowerCase()
  if (t.includes('opencode')) return 'agent-opencode'
  if (t.includes('claude')) return 'agent-claude'
  if (t.includes('gpt')) return 'agent-gpt'
  if (t.includes('gemini')) return 'agent-gemini'
  return ''
}

function shortTime(iso: string): string {
  const d = new Date(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z')
  if (Number.isNaN(d.getTime())) return ''
  const mins = Math.round((Date.now() - d.getTime()) / 60_000)
  if (mins < 1) return 'now'
  if (mins < 60) return `${mins}m`
  if (mins < 60 * 24) return `${Math.round(mins / 60)}h`
  return `${Math.round(mins / (60 * 24))}d`
}

export default function CardItem({ card, workers, onOpen, overlay }: Props) {
  const sortable = useSortable({ id: card.id, disabled: overlay })
  const worker = workers.find((w) => w.id === card.worker_id)
  const promptDot = card.prompt_frozen === null ? 'live' : 'frozen'
  const updated = shortTime(card.updated_at)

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
        {card.open_review_count ? (
          <span className="badge review-requested" title="Review Requested">
            ✋ {card.open_review_count}
          </span>
        ) : null}
        {card.open_question_count ? (
          <span className="badge needs-input" title="Needs Human Input">
            ❓ {card.open_question_count}
          </span>
        ) : null}
        {worker && <span className={`chip ${agentClass(worker.agent_type)}`}>{worker.name}</span>}
        <span className={`dot ${promptDot}`} title={`prompt: ${promptDot}`} />
        {updated && <span className="card-updated" title={card.updated_at}>{updated}</span>}
      </div>
    </div>
  )
}
