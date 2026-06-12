import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useNotifications } from '../realtime/useNotifications'
import {
  enableDesktopNotifications,
  getPermission,
  isDesktopEnabled,
  setDesktopEnabled,
} from '../notifications/desktop'
import './notifications.css'

function timeAgo(iso: string): string {
  const then = new Date(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z').getTime()
  const mins = Math.max(0, Math.round((Date.now() - then) / 60000))
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.round(hours / 24)}d ago`
}

export function NotificationBell({ boardId }: { boardId: number | null }) {
  const { notifications, unreadCount, markAllSeen } = useNotifications(boardId)
  const [open, setOpen] = useState(false)
  const [desktopEnabled, setDesktopEnabledState] = useState(isDesktopEnabled)
  const [permission, setPermission] = useState(getPermission)
  const navigate = useNavigate()
  const ref = useRef<HTMLDivElement>(null)

  const toggleDesktop = async () => {
    if (desktopEnabled) {
      setDesktopEnabled(false)
      setDesktopEnabledState(false)
      return
    }
    const result = await enableDesktopNotifications()
    setPermission(result)
    setDesktopEnabledState(result === 'granted')
  }

  useEffect(() => {
    if (!open) return
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onClick)
    return () => document.removeEventListener('mousedown', onClick)
  }, [open])

  if (!boardId) return null

  const toggle = () => {
    setOpen((o) => {
      if (!o) markAllSeen()
      return !o
    })
  }

  return (
    <div className="notification-bell" ref={ref}>
      <button
        type="button"
        className="bell-button"
        onClick={toggle}
        title="Agent requests"
        aria-label={`Notifications: ${unreadCount} unread`}
      >
        🔔
        {unreadCount > 0 && <span className="bell-badge">{unreadCount}</span>}
      </button>
      {open && (
        <div className="bell-dropdown">
          {notifications.length === 0 ? (
            <div className="bell-empty">No pending requests</div>
          ) : (
            notifications.map((n) => (
              <button
                key={n.id}
                type="button"
                className="bell-item"
                onClick={() => {
                  setOpen(false)
                  navigate(`/board/${boardId}?card=${n.card_id}`)
                }}
              >
                <span className="bell-item-icon">{n.kind === 'review' ? '✋' : '❓'}</span>
                <span className="bell-item-body">
                  <span className="bell-item-title">
                    {n.card_title ?? `#${n.card_id}`} <span className="bell-item-id">#{n.card_id}</span>
                  </span>
                  <span className="bell-item-meta">
                    {n.asked_by || 'agent'} · {n.kind === 'review' ? 'review request' : 'question'} ·{' '}
                    {timeAgo(n.created_at)}
                  </span>
                </span>
              </button>
            ))
          )}
          <div className="bell-footer">
            {permission === 'unsupported' ? (
              <span className="bell-footer-note">Browser notifications not supported</span>
            ) : permission === 'denied' ? (
              <span className="bell-footer-note">
                Browser notifications blocked — allow them in your browser settings
              </span>
            ) : (
              <label className="bell-footer-toggle">
                <input
                  type="checkbox"
                  checked={desktopEnabled && permission === 'granted'}
                  onChange={toggleDesktop}
                />
                Browser notifications
              </label>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
