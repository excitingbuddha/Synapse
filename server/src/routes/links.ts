import { Hono } from 'hono'
import type { Env } from '../app'

export function linksRoutes() {
  return new Hono<Env>()
}
