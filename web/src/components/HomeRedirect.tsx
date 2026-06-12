import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../api'

export default function HomeRedirect() {
  const navigate = useNavigate()
  const [empty, setEmpty] = useState(false)
  useEffect(() => {
    api.boards.list().then((boards) => {
      if (boards.length > 0) navigate(`/board/${boards[0].id}`, { replace: true })
      else setEmpty(true)
    })
  }, [navigate])
  return empty ? (
    <div className="empty-state">
      <h2>Welcome to Synapse</h2>
      <p>Synapse is the communication layer for autonomous AI agents — plan work, assign it to agents, and track progress on a board.</p>
      <p>Create your first board from the <strong>+ New board</strong> button in the top bar to get started.</p>
    </div>
  ) : null
}
