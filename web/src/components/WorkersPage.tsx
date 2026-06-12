import { useEffect, useState } from 'react'
import { api } from '../api'
import type { Worker } from '../types'
import Dialog from './Dialog'
import ConfirmDialog from './ConfirmDialog'
import '../settings.css'

const FIELDS = [
  ['name', 'Name'], ['agent_type', 'Agent type'], ['model', 'Model'],
  ['environment', 'Environment'], ['default_working_dir', 'Working dir'], ['notes', 'Notes'],
] as const

export default function WorkersPage() {
  const [workers, setWorkers] = useState<Worker[]>([])
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [deleting, setDeleting] = useState<Worker | null>(null)
  const reload = () => api.workers.list().then(setWorkers)
  useEffect(() => { reload() }, [])

  async function add() {
    if (!name.trim()) return
    await api.workers.create({ name: name.trim() })
    setName('')
    setAdding(false)
    reload()
  }

  if (workers.length === 0) {
    return (
      <div className="settings-page">
        <h1>Workers <button onClick={() => setAdding(true)}>+ Add worker</button></h1>
        <div className="empty-state">
          <h2>No agents yet</h2>
          <p>Add a worker to assign tasks to an AI agent (OpenCode, Claude, GPT, Gemini) and track who is doing what.</p>
          <button className="dialog-primary" onClick={() => setAdding(true)}>+ Add your first worker</button>
        </div>
        {adding && (
          <Dialog
            title="New worker"
            onClose={() => { setAdding(false); setName('') }}
            footer={
              <>
                <button onClick={() => { setAdding(false); setName('') }}>Cancel</button>
                <button className="dialog-primary" onClick={add} disabled={!name.trim()}>Create</button>
              </>
            }
          >
            <label className="field">
              <span>Worker name</span>
              <input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') add() }}
                placeholder="e.g. opencode-1"
              />
            </label>
          </Dialog>
        )}
      </div>
    )
  }

  return (
    <div className="settings-page">
      <h1>Workers <button onClick={() => setAdding(true)}>+ Add worker</button></h1>
      <table>
        <thead>
          <tr>{FIELDS.map(([, l]) => <th key={l}>{l}</th>)}<th>Active</th><th /></tr>
        </thead>
        <tbody>
          {workers.map((w) => (
            <tr key={w.id} className={w.active ? '' : 'inactive'}>
              {FIELDS.map(([f]) => (
                <td key={f}>
                  <input
                    defaultValue={w[f]}
                    onBlur={(e) => e.target.value !== w[f] &&
                      api.workers.update(w.id, { [f]: e.target.value }).then(reload)}
                  />
                </td>
              ))}
              <td>
                <input type="checkbox" checked={w.active === 1}
                  onChange={(e) => api.workers.update(w.id, { active: e.target.checked }).then(reload)} />
              </td>
              <td>
                <button className="ghost" onClick={() => setDeleting(w)}>×</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {adding && (
        <Dialog
          title="New worker"
          onClose={() => { setAdding(false); setName('') }}
          footer={
            <>
              <button onClick={() => { setAdding(false); setName('') }}>Cancel</button>
              <button className="dialog-primary" onClick={add} disabled={!name.trim()}>Create</button>
            </>
          }
        >
          <label className="field">
            <span>Worker name</span>
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') add() }}
              placeholder="e.g. opencode-1"
            />
          </label>
        </Dialog>
      )}
      {deleting && (
        <ConfirmDialog
          title="Delete worker"
          message={`Delete ${deleting.name}?`}
          confirmLabel="Delete"
          danger
          onConfirm={() => { api.workers.remove(deleting.id).then(reload); setDeleting(null) }}
          onCancel={() => setDeleting(null)}
        />
      )}
    </div>
  )
}
