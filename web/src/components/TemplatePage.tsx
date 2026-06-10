import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { api } from '../api'
import '../settings.css'

const PLACEHOLDERS = [
  'title', 'repo', 'branch', 'goal', 'context', 'acceptance_criteria',
  'constraints', 'worker_profile', 'expected_output', 'do_not_do', 'priority', 'pr_url',
]

export default function TemplatePage() {
  const { boardId } = useParams()
  const id = Number(boardId)
  const [template, setTemplate] = useState('')
  const [saved, setSaved] = useState(false)

  useEffect(() => { api.boards.get(id).then((b) => setTemplate(b.prompt_template)) }, [id])

  async function save() {
    await api.boards.update(id, { prompt_template: template })
    setSaved(true)
    setTimeout(() => setSaved(false), 1500)
  }

  return (
    <div className="settings-page">
      <h1>Prompt template <button onClick={save}>{saved ? 'Saved!' : 'Save'}</button></h1>
      <p className="muted">
        Placeholders: {PLACEHOLDERS.map((p) => <code key={p}>{'{{' + p + '}}'}</code>)}
      </p>
      <textarea
        className="template-editor"
        value={template}
        onChange={(e) => setTemplate(e.target.value)}
        rows={28}
      />
    </div>
  )
}
