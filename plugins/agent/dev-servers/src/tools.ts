import type { McpGroup, McpTool, McpToolContext, McpTools } from '@sand/mcp-server/contract'
import { joinDisposers } from '@sand/util'
import { z } from 'zod'
import { type DevServer, devServerList, devServerOpen, devServerShare, devServerStop, ONE_SITE } from './contract'

type DevServerInput = z.output<typeof devServerInput>

const ACTIONS = ['list', 'open', 'stop', 'share'] as const

const READ_ACTIONS = new Set<DevServerInput['action']>(['list'])

const LINKS_NOTE = 'Each link opens it once, within 10 minutes'

const GROUP: McpGroup = {
  name: 'dev-servers',
  label: 'Dev servers',
  summary: 'share websites with the user, and list, open and stop the web servers your threads and bots started',
}

const devServerInput = z.object({
  action: z.enum(ACTIONS).describe('The dev server operation to perform'),
  thread: z.string().optional().describe("For list, only this thread's or bot's servers"),
  port: z.number().int().positive().optional().describe('Server port (for open, stop, or share of a running server)'),
  folder: z.string().min(1).optional().describe('For share, a folder of static files to serve'),
  title: z.string().min(1).optional().describe('For share, the name shown on the card'),
})

function required<T>(value: T | undefined, field: string): T {
  if (value === undefined) throw new Error(`Missing required field: ${field}`)
  return value
}

const serverLine = ({ port, name, command, session }: DevServer) => `- ${port}: ${command} (${name}, started by ${session})`

const serversText = (servers: DevServer[]) => (servers.length ? servers.map(serverLine).join('\n') : 'No dev servers running.')

const linksText = (links: string[]) => [`${LINKS_NOTE}:`, ...links].join('\n')

const sharedText = (port: number, links: string[]) =>
  [
    `Shared port ${port} as a card in the chat; the user opens it there, so don't paste links.`,
    `Only for a user who isn't in this chat. ${linksText(links)}`,
  ].join('\n')

const stopText = (port: number, stopped: boolean) => (stopped ? `Stopped the server on port ${port}.` : `No server of a thread or bot listens on port ${port}.`)

async function runDevServer(input: DevServerInput, { call }: McpToolContext) {
  switch (input.action) {
    case 'list':
      return serversText(await call(devServerList, { session: input.thread }))
    case 'open':
      return linksText(await call(devServerOpen, { port: required(input.port, 'port') }))
    case 'stop': {
      const port = required(input.port, 'port')
      return stopText(port, await call(devServerStop, { port }))
    }
    case 'share': {
      if ((input.folder === undefined) === (input.port === undefined)) throw new Error(ONE_SITE)
      const { port } = await call(devServerShare, { folder: input.folder, port: input.port, title: input.title })
      return sharedText(port, await call(devServerOpen, { port }))
    }
  }
}

const devServerTool: McpTool<typeof devServerInput> = {
  name: 'dev_server',
  description: 'List, open, stop, and share web servers or static folders started by threads and bots.',
  input: devServerInput,
  access: 'operate',
  act: ({ action }) => ({ effect: READ_ACTIONS.has(action) ? 'read' : 'run' }),
  group: GROUP.name,
  run: runDevServer,
}

const offerDevServerTools = (tools: McpTools) => joinDisposers(tools.group(GROUP), tools.register(devServerTool))

export { devServerTool, offerDevServerTools, stopText }
