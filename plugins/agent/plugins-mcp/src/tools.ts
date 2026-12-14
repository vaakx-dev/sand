import type { McpGroup, McpTool, McpToolContext, McpTools } from '@sand/mcp-server/contract'
import { pluginsReport, pluginsShow } from '@sand/plugins/contract'
import { pluginsReload } from '@sand/reload/contract'
import { joinDisposers } from '@sand/util'
import { z } from 'zod'
import { pluginDetail, pluginList } from './listing'
import { reloadNote } from './reloaded'

type PluginInput = z.output<typeof pluginInput>

const ACTIONS = ['list', 'show', 'reload'] as const

const READ_ACTIONS = new Set<PluginInput['action']>(['list', 'show'])

const GROUP: McpGroup = { name: 'plugins', label: 'sand plugins', summary: "inspect sand's plugins and web extensions and their errors, and reload them" }

const STATUS_FILTERS = ['failed', 'off', 'active', 'all'] as const

const pluginInput = z.object({
  action: z.enum(ACTIONS).describe('The plugin operation to perform'),
  name: z.string().min(1).optional().describe('For show, the plugin name, folder name, or web extension id'),
  status: z
    .enum(STATUS_FILTERS)
    .optional()
    .describe('For list, filter by status (default: summary counts + non-active problems; pass "all" to include active plugins)'),
  query: z.string().trim().min(1).optional().describe('For list, filter plugins by name, add-on, or problem substring (case-insensitive)'),
})

function required<T>(value: T | undefined, field: string): T {
  if (value === undefined) throw new Error(`Missing required field: ${field}`)
  return value
}

async function runPlugin(input: PluginInput, { call }: McpToolContext) {
  switch (input.action) {
    case 'list':
      return pluginList(await call(pluginsReport, {}), { status: input.status, query: input.query })
    case 'show':
      return pluginDetail(await call(pluginsShow, { name: required(input.name, 'name') }))
    case 'reload':
      return reloadNote(await call(pluginsReload, {}))
  }
}

const pluginTool: McpTool<typeof pluginInput> = {
  name: 'plugin',
  description: 'Inspect sand plugins and web extensions, view errors, and reload plugins from disk.',
  input: pluginInput,
  access: 'operate',
  act: ({ action }) => ({ effect: READ_ACTIONS.has(action) ? 'read' : 'run' }),
  group: GROUP.name,
  run: runPlugin,
}

const offerPluginTools = (tools: McpTools) => joinDisposers(tools.group(GROUP), tools.register(pluginTool))

export { offerPluginTools, pluginTool }
