export interface RealtimeEvent {
  type: string
  timestamp: string
  payload: Record<string, unknown>
}

export type SocketStatus = 'connecting' | 'open' | 'closed'

type EventListener = (event: RealtimeEvent) => void
type StatusListener = (status: SocketStatus) => void

const MIN_BACKOFF = 500
const MAX_BACKOFF = 10_000

export class RealtimeSocket {
  private ws: WebSocket | null = null
  private backoff = MIN_BACKOFF
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private disposed = false
  private eventListeners = new Set<EventListener>()
  private statusListeners = new Set<StatusListener>()
  status: SocketStatus = 'connecting'
  private url: string

  constructor(url: string) {
    this.url = url
    this.connect()
  }

  private connect() {
    if (this.disposed) return
    this.setStatus('connecting')
    const ws = new WebSocket(this.url)
    this.ws = ws

    ws.onopen = () => {
      this.backoff = MIN_BACKOFF
      this.setStatus('open')
    }

    ws.onmessage = (e) => {
      let msg: RealtimeEvent
      try {
        msg = JSON.parse(e.data)
      } catch {
        return
      }
      if (msg.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong' }))
        return
      }
      this.eventListeners.forEach((fn) => fn(msg))
    }

    ws.onclose = () => {
      if (this.ws !== ws) return
      this.ws = null
      this.setStatus('closed')
      this.scheduleReconnect()
    }

    ws.onerror = () => {
      ws.close()
    }
  }

  private scheduleReconnect() {
    if (this.disposed || this.reconnectTimer) return
    const delay = this.backoff
    this.backoff = Math.min(this.backoff * 2, MAX_BACKOFF)
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this.connect()
    }, delay)
  }

  private setStatus(status: SocketStatus) {
    this.status = status
    this.statusListeners.forEach((fn) => fn(status))
  }

  onEvent(fn: EventListener): () => void {
    this.eventListeners.add(fn)
    return () => this.eventListeners.delete(fn)
  }

  onStatus(fn: StatusListener): () => void {
    this.statusListeners.add(fn)
    return () => this.statusListeners.delete(fn)
  }

  dispose() {
    this.disposed = true
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    this.ws?.close()
    this.ws = null
    this.eventListeners.clear()
    this.statusListeners.clear()
  }
}

export function defaultSocketUrl(): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${proto}//${window.location.host}/ws`
}
