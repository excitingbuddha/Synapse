import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { api } from '../api'
import type { Board } from '../types'
import '../board.css'

export default function TopNav() {
  const [boards, setBoards] = useState<Board[]>([])
  const location = useLocation()
  const boardId = location.pathname.match(/^\/board\/(\d+)/)?.[1]
  const navigate = useNavigate()

  useEffect(() => { api.boards.list().then(setBoards) }, [boardId])

  async function newBoard() {
    const name = window.prompt('Board name?')
    if (!name) return
    const b = await api.boards.create(name)
    navigate(`/board/${b.id}`)
  }

  return (
    <nav className="topnav">
      <span className="brand">Agent Workbench</span>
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
    </nav>
  )
}
