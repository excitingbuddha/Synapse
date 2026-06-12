import { useState } from 'react'
import Dialog from './Dialog'
import type { CardDetail } from '../types'

export type TaskSource = 'Heuristic' | 'Agent proposal' | 'Manual'

export function suggestTasks(card: CardDetail): string[] {
  const lines = `${card.acceptance_criteria ?? ''}\n${card.goal ?? ''}`
    .split('\n')
    .map((l) => l.replace(/^\s*([-*]|\d+[.)])\s+/, '').trim())
    .filter((l) => l.length > 0)
  const existing = new Set((card.children ?? []).map((ch) => ch.title.trim().toLowerCase()))
  const fromBullets = lines.filter((l) => !existing.has(l.toLowerCase()))
  const base = fromBullets.length > 0 ? fromBullets : ['Backend / API', 'UI', 'Tests', 'Documentation']
  return base.filter((t) => !existing.has(t.trim().toLowerCase()))
}

export default function TaskGenDialog({
  card,
  onClose,
  onGenerate,
}: {
  card: CardDetail
  onClose: () => void
  onGenerate: (titles: string[]) => void
}) {
  const [tasks, setTasks] = useState<string[]>(() => suggestTasks(card))
  const [source] = useState<TaskSource>('Heuristic')
  const update = (i: number, v: string) => setTasks((t) => t.map((x, j) => (j === i ? v : x)))
  const remove = (i: number) => setTasks((t) => t.filter((_, j) => j !== i))
  const add = () => setTasks((t) => [...t, ''])
  const valid = tasks.map((t) => t.trim()).filter((t) => t.length > 0)
  return (
    <Dialog
      title="Generate tasks"
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose}>Cancel</button>
          <button className="dialog-primary" onClick={() => onGenerate(valid)} disabled={valid.length === 0}>
            Create {valid.length} task{valid.length === 1 ? '' : 's'}
          </button>
        </>
      }
    >
      <p className="create-hint">Source: {source}</p>
      <div className="task-gen-list">
        {tasks.map((t, i) => (
          <div className="task-gen-row" key={i}>
            <input value={t} onChange={(e) => update(i, e.target.value)} placeholder="Task title" />
            <button className="ghost" onClick={() => remove(i)}>×</button>
          </div>
        ))}
      </div>
      <button onClick={add}>+ Add task</button>
    </Dialog>
  )
}
