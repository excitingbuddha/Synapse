import type { RealtimeEvent } from '../realtime/socket'

export const DESKTOP_PREF_KEY = 'synapse.notifications.desktop'

export type DesktopPermission = 'unsupported' | 'default' | 'granted' | 'denied'

export interface DesktopNotification {
  title: string
  body: string
  cardId: number
  boardId: number
}

export function isSupported(): boolean {
  return typeof Notification !== 'undefined'
}

export function getPermission(): DesktopPermission {
  if (!isSupported()) return 'unsupported'
  return Notification.permission
}

export function isDesktopEnabled(): boolean {
  try {
    return localStorage.getItem(DESKTOP_PREF_KEY) === 'true'
  } catch {
    return false
  }
}

export function setDesktopEnabled(enabled: boolean) {
  try {
    localStorage.setItem(DESKTOP_PREF_KEY, String(enabled))
  } catch {
    // ignore storage failures
  }
}

export async function enableDesktopNotifications(): Promise<DesktopPermission> {
  if (!isSupported()) return 'unsupported'
  let permission = Notification.permission
  if (permission === 'default') {
    permission = await Notification.requestPermission()
  }
  if (permission === 'granted') {
    setDesktopEnabled(true)
  }
  return permission
}

export function notify(title: string, options?: NotificationOptions & { onClick?: () => void }): boolean {
  if (!isSupported()) return false
  if (!isDesktopEnabled()) return false
  if (Notification.permission !== 'granted') return false
  if (!document.hidden) return false
  const { onClick, ...rest } = options ?? {}
  const notification = new Notification(title, rest)
  if (onClick) {
    notification.onclick = () => {
      window.focus()
      onClick()
      notification.close()
    }
  }
  return true
}

export function describeEvent(event: RealtimeEvent): DesktopNotification | null {
  const payload = event.payload
  const boardId = Number(payload.boardId)
  const cardId = Number(payload.cardId)
  if (!Number.isFinite(boardId) || !Number.isFinite(cardId)) return null
  switch (event.type) {
    case 'QuestionAsked':
      return { title: 'Agent question', body: questionText(payload), cardId, boardId }
    case 'ReviewRequested':
      return { title: 'Review requested', body: questionText(payload), cardId, boardId }
    case 'CardBlocked':
      return {
        title: 'Card blocked',
        body: typeof payload.reason === 'string' ? payload.reason : 'A card was blocked',
        cardId,
        boardId,
      }
    case 'CardCompleted':
      return { title: 'Card done', body: 'A card was moved to Done', cardId, boardId }
    default:
      return null
  }
}

function questionText(payload: Record<string, unknown>): string {
  const question = payload.question
  if (question && typeof question === 'object' && 'question' in question) {
    const text = (question as { question: unknown }).question
    if (typeof text === 'string') return text
  }
  return 'An agent needs your input'
}
