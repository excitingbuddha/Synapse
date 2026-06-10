import { useEffect, useState } from 'react'
import { api } from '../api'
import type { Worker } from '../types'
import '../settings.css'

const FIELDS = [
  ['name', 'Name'], ['agent_type', 'Agent type'], ['model', 'Model'],
  ['environment', 'Environment'], ['default_working_dir', 'Working dir'], ['notes', 'Notes'],
] as const

export default function WorkersPage() {
  const [workers, setWorkers] = useState<Worker[]>([])
  const reload = () => api.workers.list().then(setWorkers)
  useEffect(() => { reload() }, [])

  async function add() {
    const name = window.prompt('Worker name?')
    if (!name) return
    await api.workers.create({ name })
    reload()
  }

  return (
    <div className="settings-page">
      <h1>Workers <button onClick={add}>+ Add worker</button></h1>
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
                <button className="ghost" onClick={() =>
                  window.confirm(`Delete ${w.name}?`) && api.workers.remove(w.id).then(reload)}>×</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
