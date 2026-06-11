import { upgradeWebSocket } from '@hono/node-server'
import type { WSContext } from 'hono/ws'
import { hub } from './publisher'

export const wsHandler = upgradeWebSocket(() => {
  let tracked: ReturnType<typeof hub.add> | null = null
  return {
    onOpen(_evt, ws: WSContext) {
      tracked = hub.add({
        send: (data) => ws.send(data),
        close: () => ws.close(),
      })
    },
    onMessage(evt) {
      if (!tracked) return
      const raw = typeof evt.data === 'string' ? evt.data : ''
      if (!raw) return
      try {
        const msg = JSON.parse(raw)
        if (msg && (msg.type === 'pong' || msg.type === 'ping')) {
          hub.markAlive(tracked)
        }
      } catch {
        /* ignore malformed client frames */
      }
    },
    onClose() {
      if (tracked) hub.remove(tracked)
      tracked = null
    },
    onError() {
      if (tracked) hub.remove(tracked)
      tracked = null
    },
  }
})
