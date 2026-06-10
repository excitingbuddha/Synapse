import { Hono } from 'hono'
import type { Env } from '../app'

export function promptRoutes() {
  return new Hono<Env>()
}
