import type { McpGroup, McpTool, McpTools } from '@sand/mcp-server/contract'
import { joinDisposers } from '@sand/util'
import { z } from 'zod'
import { type DevServer, devServerList, devServerOpen, devServerShare, devServerStop, shareInput } from './contract'

const group: McpGroup = { name: 'dev-servers', label: 'Dev servers', summary: 'share websites with the user, and list, open and stop the web servers your threads and bots started' }

const LINKS_NOTE = 'Each link opens it once, within 10 minutes'

const listInput = z.object({
  thread: z.string().optional().describe("Only this thread's or bot's servers"),
})

const portInput = z.object({
  port: z.number().int().positive().describe('The port the server listens on, from dev_server_list'),
})

const serverLine = ({ port, name, command, session }: DevServer) => `- ${port}: ${command} (${name}, started by ${session})`

const serversText = (servers: DevServer[]) => (servers.length ? servers.map(serverLine).join('\n') : 'No dev servers running.')

const linksText = (links: string[]) => [`${LINKS_NOTE}:`, ...links].join('\n')

const sharedText = (port: number, links: string[]) =>
  [
    `Shared port ${port} as a card in the chat; the user opens it there, so don't paste links.`,
    `Only for a user who isn't in this chat. ${linksText(links)}`,
  ].join('\n')

const stopText = (port: number, stopped: boolean) => (stopped ? `Stopped the server on port ${port}.` : `No server of a thread or bot listens on port ${port}.`)

const listTool: McpTool<typeof listInput> = {
  name: 'dev_server_list',
  description:
    'List the running web servers threads and bots started on this PC, including ones left after their command or turn ended',
  input: listInput,
  access: 'read',
  group: group.name,
  run: async ({ thread }, { call }) => serversText(await call(devServerList, { session: thread })),
}

const openTool: McpTool<typeof portInput> = {
  name: 'dev_server_open',
  description:
    "Get one-time links that open a dev server on the user's other devices, like their phone. To show the user a website, use dev_server_share instead",
  input: portInput,
  access: 'operate',
  group: group.name,
  run: async ({ port }, { call }) => linksText(await call(devServerOpen, { port })),
}

const shareTool: McpTool<ReturnType<typeof shareInput>> = {
  name: 'dev_server_share',
  description:
    'Show the user a website you made: serves a folder of static files, or shares a web server this thread started, as a card in the chat that opens it on their PC or phone. Use it whenever you built a site or page for the user to open',
  input: shareInput(z),
  access: 'operate',
  group: group.name,
  async run(input, { call }) {
    const { port } = await call(devServerShare, input)
    return sharedText(port, await call(devServerOpen, { port }))
  },
}

const stopTool: McpTool<typeof portInput> = {
  name: 'dev_server_stop',
  description: 'Stop a web server a thread or bot started on this PC, with its processes',
  input: portInput,
  access: 'operate',
  group: group.name,
  run: async ({ port }, { call }) => stopText(port, await call(devServerStop, { port })),
}

const offerDevServerTools = (tools: McpTools) => joinDisposers(tools.group(group), tools.register(listTool), tools.register(shareTool), tools.register(openTool), tools.register(stopTool))

export { offerDevServerTools, stopText }
