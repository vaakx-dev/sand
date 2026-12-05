import type { McpGroup, McpTool, McpTools } from '@sand/mcp-server/contract'
import { joinDisposers } from '@sand/util'
import { z } from 'zod'
import { botWatchCreate, botWatchKinds, botWatchList, botWatchRemove, watchOptions } from './contract'
import { kindsText, watchesText, watchText } from './text'

const group: McpGroup = { name: 'watches', label: 'Watches', summary: 'wake a bot when something it follows changes' }

const bot = z.string().optional().describe('Default: you')

const anyKind = z.looseObject({ kind: z.string() }).describe('The kind and its fields, from watch_kinds')

const createInput = watchOptions(z).extend({
  bot,
  label: z.string().trim().min(1).max(60).describe('Short name the user sees'),
  instructions: z.string().trim().min(1).describe('What to do when it changes'),
  job: z.string().optional().describe('Job id, if part of a job'),
  watch: anyKind,
})
const listInput = z.object({ bot })
const removeInput = z.object({ id: z.string() })
const kindsInput = z.object({})

const createTool: McpTool = {
  name: 'watch_create',
  description: 'Wake a bot when something changes, free until then. Prefer it to polling on a schedule.',
  input: createInput,
  access: 'operate',
  group: group.name,
  run: async ({ watch: { kind, ...input }, ...rest }, { call }) => `Made watch ${watchText(await call(botWatchCreate, { ...rest, kind, input }))}`,
} satisfies McpTool<typeof createInput>

const listTool: McpTool = {
  name: 'watch_list',
  description: "List a bot's watches",
  input: listInput,
  access: 'read',
  group: group.name,
  run: async (input, { call }) => watchesText(await call(botWatchList, input)),
} satisfies McpTool<typeof listInput>

const removeTool: McpTool = {
  name: 'watch_remove',
  description: 'Stop a watch for good',
  input: removeInput,
  access: 'operate',
  group: group.name,
  run: async ({ id }, { call }) => ((await call(botWatchRemove, { watch: id })) ? `Removed watch ${id}.` : `No watch ${id}.`),
} satisfies McpTool<typeof removeInput>

const kindsTool: McpTool = {
  name: 'watch_kinds',
  description: 'List what a watch can follow, with the fields of each',
  input: kindsInput,
  access: 'read',
  group: group.name,
  run: async (_, { call }) => kindsText(await call(botWatchKinds, {})),
} satisfies McpTool<typeof kindsInput>

export const offerWatchTools = (found: McpTools) => joinDisposers(found.group(group), ...[createTool, listTool, removeTool, kindsTool].map(tool => found.register(tool)))
