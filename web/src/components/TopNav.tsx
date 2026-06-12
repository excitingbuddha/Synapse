import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { api } from '../api'
import type { Board } from '../types'
import { useRealtimeEvents, useRealtimeStatus } from '../realtime/useRealtime'
import '../board.css'

const STATUS_LABEL = { open: 'LIVE', connecting: 'CONNECTING', closed: 'OFFLINE' } as const

export default function TopNav() {
  const [boards, setBoards] = useState<Board[]>([])
  const location = useLocation()
  const boardId = location.pathname.match(/^\/board\/(\d+)/)?.[1]
  const navigate = useNavigate()
  const status = useRealtimeStatus()

  useEffect(() => { api.boards.list().then(setBoards) }, [boardId])

  useRealtimeEvents((event) => {
    if (event.type === 'BoardUpdated') api.boards.list().then(setBoards)
  })

  async function newBoard() {
    const name = window.prompt('Board name?')
    if (!name) return
    const b = await api.boards.create(name)
    navigate(`/board/${b.id}`)
  }

  return (
    <nav className="topnav">
      <span className="brand" title="The communication layer for autonomous AI agents.">Synapse</span>
      <select
        value={boardId ?? ''}
        onChange={(e) => e.target.value && navigate(`/board/${e.target.value}`)}
      >
        <option value="" disabled>Select board…</option>
        {boards.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
      </select>
      <button onClick={newBoard}>+ New board</button>
      <span className="spacer" />
      {boardId && <Link to={`/board/${boardId}/template`}>Template</Link>}
      <Link to="/workers">Workers</Link>
      <span className={`live-pill live-${status}`} title={`Realtime: ${status}`}>
        <span className="live-dot" />
        {STATUS_LABEL[status]}
      </span>
    </nav>
  )
}
