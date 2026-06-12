import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../api'
import type { BoardQuestion } from '../types'
import { useRealtimeEvents } from './useRealtime'
import { useToast } from '../components/Toast'
import { describeEvent, notify } from '../notifications/desktop'

const seenKey = (boardId: number) => `synapse.notifications.seen.${boardId}`

function loadSeen(boardId: number): Set<number> {
  try {
    const raw = localStorage.getItem(seenKey(boardId))
    if (!raw) return new Set()
    return new Set(JSON.parse(raw) as number[])
  } catch {
    return new Set()
  }
}

function saveSeen(boardId: number, seen: Set<number>) {
  try {
    localStorage.setItem(seenKey(boardId), JSON.stringify([...seen]))
  } catch {
    // ignore storage failures; everything stays unread
  }
}

export function useNotifications(boardId: number | null) {
  const [items, setItems] = useState<BoardQuestion[]>([])
  const [seen, setSeen] = useState<Set<number>>(new Set())
  const toast = useToast()
  const navigate = useNavigate()

  useEffect(() => {
    if (!boardId) {
      setItems([])
      return
    }
    setSeen(loadSeen(boardId))
    let cancelled = false
    api.questions
      .openForBoard(boardId)
      .then((rows) => {
        if (!cancelled) setItems(rows)
      })
      .catch(() => {
        if (!cancelled) setItems([])
      })
    return () => {
      cancelled = true
    }
  }, [boardId])

  useRealtimeEvents((event) => {
    if (!boardId) return
    const payload = event.payload as {
      boardId?: number
      cardId?: number
      question?: BoardQuestion
    }
    if (payload.boardId !== boardId) return
    const desktop = describeEvent(event)
    if (desktop) {
      notify(desktop.title, {
        body: desktop.body,
        tag: `synapse-${event.type}-${desktop.cardId}`,
        onClick: () => navigate(`/board/${desktop.boardId}?card=${desktop.cardId}`),
      })
    }
    if (!payload.question) return
    const q = payload.question
    if (event.type === 'QuestionAsked' || event.type === 'ReviewRequested') {
      setItems((prev) => [q, ...prev.filter((i) => i.id !== q.id)])
      const label = q.kind === 'review' ? 'review requested' : 'question asked'
      toast.show(`${q.asked_by || 'Agent'}: ${label} on "${q.card_title ?? `card #${q.card_id}`}"`, 'info')
    } else if (
      event.type === 'QuestionAnswered' ||
      event.type === 'ReviewResolved' ||
      event.type === 'QuestionDismissed'
    ) {
      setItems((prev) => prev.filter((i) => i.id !== q.id))
    }
  })

  const markAllSeen = useCallback(() => {
    if (!boardId) return
    const next = new Set(items.map((i) => i.id))
    setSeen(next)
    saveSeen(boardId, next)
  }, [boardId, items])

  const unreadCount = items.filter((i) => !seen.has(i.id)).length

  return { notifications: items, unreadCount, markAllSeen }
}
