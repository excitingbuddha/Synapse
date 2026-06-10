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
  return empty ? <p className="empty-state">No boards yet — create one from the top bar.</p> : null
}
