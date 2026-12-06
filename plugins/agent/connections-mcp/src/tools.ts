import { connectionCancel, connectionClient, connectionRemove, connectionSave, connectionStart, connectionState } from '@sand/connections/contract'
import type { McpGroup, McpTool, McpToolContext, McpTools } from '@sand/mcp-server/contract'
import { joinDisposers } from '@sand/util'
import { z } from 'zod'
import { connectionList } from './connection'

type ConnectionInput = z.output<typeof connectionInput>

const ACTIONS = ['list', 'set_client', 'start', 'cancel', 'save', 'remove'] as const

const READ_ACTIONS = new Set<ConnectionInput['action']>(['list'])

const GROUP: McpGroup = {
  name: 'connections',
  label: 'Connections',
  summary: 'connect and disconnect your accounts at other services, like Google, Outlook or iCloud calendars',
}

const connectionInput = z.object({
  action: z.enum(ACTIONS).describe('The connection operation to perform'),
  kind: z.string().min(1).optional().describe('Account kind from list (for set_client, start, save)'),
  id: z.string().min(1).optional().describe('OAuth client ID (for set_client)'),
  secret: z.string().optional().describe('OAuth client secret (for set_client)'),
  readOnly: z.boolean().optional().describe('Ask for read-only access (for start)'),
  flow: z.string().min(1).optional().describe('Flow id returned by start (for cancel)'),
  values: z.record(z.string(), z.string()).optional().describe('Form field values by key from list (for save)'),
  account: z.string().min(1).optional().describe('Connected account id from list (for remove)'),
})

function required<T>(value: T | undefined, field: string): T {
  if (value === undefined) throw new Error(`Missing required field: ${field}`)
  return value
}

async function runConnection(input: ConnectionInput, { call }: McpToolContext) {
  switch (input.action) {
    case 'list':
      return connectionList(await call(connectionState, {}))
    case 'set_client': {
      const kind = required(input.kind, 'kind')
      const id = required(input.id, 'id')
      await call(connectionClient, { kind, id, secret: input.secret })
      return `${kind} now signs in with client ${id}. Connect with action "start".`
    }
    case 'start': {
      const kind = required(input.kind, 'kind')
      const { flow, url } = await call(connectionStart, { kind, readOnly: input.readOnly })
      return `Hand the user this URL to connect: ${url}\nFlow id: ${flow}`
    }
    case 'cancel': {
      const flow = required(input.flow, 'flow')
      return (await call(connectionCancel, { flow })) ? 'Stopped the sign-in.' : 'No sign-in is waiting with that flow id.'
    }
    case 'save': {
      const kind = required(input.kind, 'kind')
      const values = required(input.values, 'values')
      const account = await call(connectionSave, { kind, values })
      return `Connected ${account.name} as ${account.id}.`
    }
    case 'remove': {
      const account = required(input.account, 'account')
      await call(connectionRemove, { account })
      return `Disconnected ${account}.`
    }
  }
}

const connectionTool: McpTool<typeof connectionInput> = {
  name: 'connection',
  description: 'List, connect, configure, and disconnect your accounts at external services.',
  input: connectionInput,
  secret: ['secret', 'values'],
  access: 'operate',
  act: ({ action }) => ({ effect: READ_ACTIONS.has(action) ? 'read' : 'run' }),
  group: GROUP.name,
  run: runConnection,
}

const offerConnectionTools = (tools: McpTools) => joinDisposers(tools.group(GROUP), tools.register(connectionTool))

export { connectionTool, offerConnectionTools }
