import { Hono } from 'hono'
import type { Env } from '../app'

export function cardsRoutes() {
  return new Hono<Env>()
}
