import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { DB } from '../db'
import { registerTools } from './tools'

export function buildMcpServer(db: DB): McpServer {
  const server = new McpServer({ name: 'agentworkbench', version: '0.1.0' })
  registerTools(server, db)
  return server
}
