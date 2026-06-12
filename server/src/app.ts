import { Hono } from 'hono'
import { StreamableHTTPTransport } from '@hono/mcp'
import type { DB } from './db'
import { boardsRoutes } from './routes/boards'
import { columnsRoutes } from './routes/columns'
import { cardsRoutes } from './routes/cards'
import { promptRoutes } from './routes/prompt'
import { linksRoutes } from './routes/links'
import { workersRoutes } from './routes/workers'
import { questionsRoutes } from './routes/questions'
import { exportRoutes } from './routes/export'
import { buildMcpServer } from './mcp/server'
import { wsHandler } from './realtime/websocket'

export type Env = { Variables: { db: DB } }

export function createApp(db: DB) {
  const app = new Hono<Env>()
  app.use('*', async (c, next) => {
    c.set('db', db)
    await next()
  })
  app.route('/api', boardsRoutes())
  app.route('/api', columnsRoutes())
  app.route('/api', cardsRoutes())
  app.route('/api', promptRoutes())
  app.route('/api', linksRoutes())
  app.route('/api', workersRoutes())
  app.route('/api', questionsRoutes())
  app.route('/api', exportRoutes())
  app.get('/ws', wsHandler)
  app.all('/mcp', async (c) => {
    const token = process.env.SYNAPSE_MCP_TOKEN ?? process.env.AGENT_OPS_MCP_TOKEN
    if (token) {
      const auth = c.req.header('authorization')
      if (auth !== `Bearer ${token}`) {
        return c.json({ error: 'unauthorized' }, 401)
      }
    }
    const mcpServer = buildMcpServer(db)
    const transport = new StreamableHTTPTransport()
    await mcpServer.connect(transport)
    return transport.handleRequest(c)
  })
  app.onError((err, c) => {
    console.error(err)
    return c.json({ error: 'internal error' }, 500)
  })
  return app
}
