import { request, type, wireEvent } from '@sand/host-hub/contract'

export type ServerStatus = { state: 'off' } | { state: 'connecting' } | { state: 'ready'; tools: string[] } | { state: 'failed'; error: string }

export interface ServerState {
  name: string
  address: string
  status: ServerStatus
}

export const mcpServers = request('mcp.servers', { input: z => z.object({}), output: type<ServerState[]>() })

export const mcpServersWire = wireEvent<ServerState[]>('mcp.servers')

export const mcpReconnect = request('mcp.reconnect', { input: z => z.object({ name: z.string().min(1) }), output: type<void>() })
