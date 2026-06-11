import { serve } from '@hono/node-server'
import { WebSocketServer } from 'ws'
import { createDb } from './db'
import { createApp } from './app'

const dbPath = process.env.AGENT_OPS_DB ?? './data/agent-ops.db'
const db = createDb(dbPath)
const app = createApp(db)

const wss = new WebSocketServer({ noServer: true })

serve(
  { fetch: app.fetch, port: 3001, hostname: '127.0.0.1', websocket: { server: wss } },
  (info) => {
    console.log(`agent-ops server on http://127.0.0.1:${info.port} (db: ${dbPath})`)
  },
)
