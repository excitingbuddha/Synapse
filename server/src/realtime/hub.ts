import type { EventEnvelope } from './events'

export interface Client {
  send(data: string): void
  close(): void
}

interface Tracked {
  client: Client
  alive: boolean
}

type Listener = (event: EventEnvelope) => void

const HEARTBEAT_MS = 30_000

export class Hub {
  private clients = new Set<Tracked>()
  private listeners = new Set<Listener>()
  private timer: ReturnType<typeof setInterval> | null = null

  add(client: Client): Tracked {
    const tracked: Tracked = { client, alive: true }
    this.clients.add(tracked)
    this.ensureHeartbeat()
    return tracked
  }

  remove(tracked: Tracked) {
    this.clients.delete(tracked)
    if (this.clients.size === 0) this.stopHeartbeat()
  }

  markAlive(tracked: Tracked) {
    tracked.alive = true
  }

  broadcast(event: EventEnvelope) {
    const data = JSON.stringify(event)
    for (const tracked of [...this.clients]) {
      try {
        tracked.client.send(data)
      } catch {
        this.dropDead(tracked)
      }
    }
    for (const listener of [...this.listeners]) listener(event)
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  size(): number {
    return this.clients.size
  }

  private dropDead(tracked: Tracked) {
    this.remove(tracked)
    try {
      tracked.client.close()
    } catch {
      /* already gone */
    }
  }

  private ensureHeartbeat() {
    if (this.timer) return
    this.timer = setInterval(() => this.beat(), HEARTBEAT_MS)
    if (typeof this.timer.unref === 'function') this.timer.unref()
  }

  private stopHeartbeat() {
    if (!this.timer) return
    clearInterval(this.timer)
    this.timer = null
  }

  private beat() {
    for (const tracked of [...this.clients]) {
      if (!tracked.alive) {
        this.dropDead(tracked)
        continue
      }
      tracked.alive = false
      try {
        tracked.client.send(JSON.stringify({ type: 'ping' }))
      } catch {
        this.dropDead(tracked)
      }
    }
  }
}
