import { Hono } from 'hono'
import type { DB } from './db'
import { boardsRoutes } from './routes/boards'
import { columnsRoutes } from './routes/columns'
import { cardsRoutes } from './routes/cards'
import { promptRoutes } from './routes/prompt'
import { linksRoutes } from './routes/links'
import { workersRoutes } from './routes/workers'
import { exportRoutes } from './routes/export'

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
  app.route('/api', exportRoutes())
  app.onError((err, c) => {
    console.error(err)
    return c.json({ error: 'internal error' }, 500)
  })
  return app
}
