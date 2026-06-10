import { Hono } from 'hono'
import type { Env } from '../app'

export function workersRoutes() {
  return new Hono<Env>()
}
