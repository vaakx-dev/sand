import type { McpGroup } from '@sand/mcp-server/contract'
import { z } from 'zod'

const GROUP: McpGroup = {
  name: 'login-manage',
  label: 'Manage logins',
  summary: 'add, change and remove saved logins, choose which bots and threads may use each, connect password managers and answer secret and code requests',
}

const secretValue = z.string().min(1).max(4000)

function required<T>(value: T | undefined, field: string): T {
  if (value === undefined) throw new Error(`Missing required field: ${field}`)
  return value
}

export { GROUP, required, secretValue }
