import {
  agentCreate,
  type AgentCreateInput,
  agentDelete,
  agentGet,
  agentList,
  agentNameSchema,
  agentRoleSchema,
  agentSend,
  agentStatuses,
  agentStop,
  type AgentSummary,
  agentUpdate,
  type AgentUpdatePatch,
  agentWait,
  type AgentWaitResult,
  botColorSchema,
  computerSchema,
  isChildRole,
} from '@sand/agents/contract'
import { filesInput, promptWithFiles } from '@sand/attachments/contract'
import { historyItem, historyReading, type HistoryReading, historyText, itemText, threadLinkNote } from '@sand/chats/contract'
import { compactTimeoutMs, contextCompact } from '@sand/compaction/contract'
import type { McpGroup, McpTool, McpToolContext } from '@sand/mcp-server/contract'
import { subagentPurposes } from '@sand/model/contract'
import { historyRead, type HistoryRead, itemRead, liveText, type Orchestrator } from '@sand/orchestrator/contract'
import { messagedNote } from '@sand/tools/contract'
import { oneLine } from '@sand/util'
import { isAbsolute, resolve } from 'node:path'
import { z } from 'zod'
import { agentDetailText, agentLine, agentsText, compactText, sendText, stopText, waitResultsText } from './text'

const LINK_TITLE_LENGTH = 60
const DEFAULT_SEARCH_LIMIT = 20
const MAX_SEARCH_LIMIT = 100
const NOTIFY_REQUIRED_MESSAGE =
  'notify is required when sending a prompt (no default). Explicitly pass false for no callback, true to notify yourself, or one or more target agent ids.'

const group: McpGroup = {
  name: 'agents',
  label: 'Agents',
  summary: 'search, inspect, create, message, update, stop, delete and wait for agents',
}

const notifySchema = z
  .union([z.boolean(), z.string().min(1), z.array(z.string().min(1))])
  .describe('Pass false for no callback, true to notify yourself, or one or more target agent ids.')

const mutableFields = {
  name: agentNameSchema(z).optional().describe('Agent display name (max 60 characters)'),
  initial: z.string().trim().min(1).max(2).optional().describe('Avatar initial (1-2 characters)'),
  color: botColorSchema(z).optional().describe('Avatar color'),
  group: z.string().trim().min(1).max(60).nullable().optional().describe('Sidebar group name, or null to clear'),
  computer: computerSchema(z).optional().describe('Execution environment: none, own, this-pc, or pc:<name>'),
  folders: z.array(z.string().min(1)).optional().describe('Saved folder ids attached to the agent'),
  cwd: z.string().trim().min(1).nullable().optional().describe('Working folder path, or null to clear'),
  paused: z.boolean().optional().describe('Pause or resume the agent'),
  budget: z.number().positive().max(1_000_000).nullable().optional().describe('Monthly spend limit in USD, or null for none'),
  turnsPerHour: z
    .number()
    .int()
    .min(0)
    .max(100_000)
    .nullable()
    .optional()
    .describe('Max turns per hour; 0 disables any global cap, null uses default'),
  turnsPerDay: z
    .number()
    .int()
    .min(0)
    .max(100_000)
    .nullable()
    .optional()
    .describe('Max turns per day; 0 disables any global cap, null uses default'),
  tokensPerHour: z
    .number()
    .int()
    .min(0)
    .max(1_000_000_000_000)
    .nullable()
    .optional()
    .describe('Max non-cached tokens per hour; 0 disables any global cap, null uses default'),
  tokensPerDay: z
    .number()
    .int()
    .min(0)
    .max(1_000_000_000_000)
    .nullable()
    .optional()
    .describe('Max non-cached tokens per day; 0 disables any global cap, null uses default'),
  model: z.string().trim().min(1).nullable().optional().describe('Model id or name, or null for default'),
  effort: z.string().trim().min(1).nullable().optional().describe('Reasoning effort, or null for default'),
  speed: z.enum(['normal', 'fast']).nullable().optional().describe('Speed mode, or null for default'),
}

const searchInput = z.object({
  query: z.string().trim().min(1).optional().describe('Case-insensitive substring match against agent name, id, cwd, group, or model'),
  role: agentRoleSchema(z).optional().describe('Filter by agent role'),
  parent: z.string().min(1).optional().describe('Filter by parent agent id'),
  status: z.enum(agentStatuses).optional().describe('Filter by status: idle, working, waiting, or failed'),
  updatedAfter: z.union([z.number(), z.string().min(1)]).optional().describe('Filter to agents updated at or after this Unix ms timestamp or ISO date'),
  limit: z.number().int().min(1).max(MAX_SEARCH_LIMIT).optional().describe(`Maximum agents to return (default ${DEFAULT_SEARCH_LIMIT}, max ${MAX_SEARCH_LIMIT})`),
  cursor: z.string().min(1).optional().describe('Pagination cursor from a previous agent_search result'),
})

const getInput = z.object({
  agentId: z.string().trim().optional().describe('Target agent id (defaults to yourself)'),
})

const createInput = z
  .object({
    role: agentRoleSchema(z).describe('Agent role: thread, bot, or sub'),
    purpose: z.enum(subagentPurposes).optional().describe('Subagents only. Use reviewer for independent review, otherwise worker. Omit model to use the configured choice.'),
    parent: z.string().min(1).optional().describe('Parent agent id (defaults to caller for subagents)'),
    ...mutableFields,
    prompt: z
      .string()
      .min(1)
      .optional()
      .describe(
        'Optional first message to send. Include only the goal, done criteria, and facts that change execution; omit unrelated chat history and closed discussions.',
      ),
    files: filesInput(z),
    label: z.string().trim().min(1).optional().describe('Short label for the turn'),
    fresh: z.boolean().optional().describe('Run with earlier chat omitted'),
    notify: notifySchema.optional().describe('Required when prompt is provided (no default).'),
    clientRequestId: z.string().min(1).optional().describe('Unique idempotency key for the initial prompt'),
  })
  .superRefine((data, ctx) => {
    if (data.prompt !== undefined && data.notify === undefined) {
      ctx.addIssue({ code: 'custom', path: ['notify'], message: NOTIFY_REQUIRED_MESSAGE })
    }
  })

const sendInput = z.object({
  agentId: z.string().min(1).describe('Target agent id'),
  prompt: z
    .string()
    .min(1)
    .describe('Message to send. Include only the goal, done criteria, and facts that change execution; omit unrelated chat history and closed discussions.'),
  notify: notifySchema,
  files: filesInput(z),
  label: z.string().trim().min(1).optional().describe('Short label for the turn'),
  fresh: z.boolean().optional().describe('Run with earlier chat omitted'),
  clientRequestId: z.string().min(1).optional().describe('Unique idempotency key for send'),
})

const updateInput = z.object({
  agentId: z.string().min(1).optional().describe('Target agent id (defaults to yourself)'),
  role: agentRoleSchema(z).optional().describe('Change agent role'),
  ...mutableFields,
})

const waitInput = z.object({
  agentId: z.string().min(1).optional().describe('Target agent id'),
  agentIds: z.array(z.string().min(1)).min(1).optional().describe('Target agent ids for waiting on multiple agents'),
  turn: z.string().min(1).optional().describe('Turn id to wait for'),
  until: z.enum(['end', 'attention']).optional().describe('Wait until done (end) or also when waiting on the user (attention)'),
  mode: z.enum(['any', 'all']).optional().describe('Wait mode when multiple agents are given: any (return on first completion) or all (default, wait for all)'),
  timeoutSeconds: z.number().int().positive().optional().describe('Optional wait timeout in seconds; omit to wait indefinitely'),
})

const stopInput = z.object({
  agentId: z.string().min(1).describe('Target agent id'),
  turn: z.string().min(1).optional().describe('Optional turn id to stop'),
})

const deleteInput = z.object({
  agentId: z.string().min(1).describe('Target agent id to delete'),
})

const compactInput = z.object({
  thread: z.string().optional().describe('A thread id'),
  bot: z.string().optional().describe('A bot id'),
})

const historyInput = z.object({
  thread: z.string().optional().describe('A thread id'),
  bot: z.string().optional().describe('A bot id'),
  ...historyReading(z).shape,
  ...historyItem(z).shape,
})

type SearchInput = z.output<typeof searchInput>
type CreateInput = z.output<typeof createInput>
type SendInput = z.output<typeof sendInput>
type UpdateInput = z.output<typeof updateInput>
type WaitInput = z.output<typeof waitInput>
type PatchFields = Pick<UpdateInput, keyof typeof mutableFields | 'role'>

function required<Value>(value: Value | undefined, field: string): Value {
  if (value === undefined) throw new Error(`Missing required field: ${field}`)
  return value
}

function resolveCwd(cwd: string | null | undefined, computer: UpdateInput['computer'], here: string | undefined) {
  if (cwd === undefined || cwd === null) return cwd
  if (!here || computer?.startsWith('pc:') || isAbsolute(cwd) || cwd.startsWith('~')) return cwd
  return resolve(here, cwd)
}

function mutablePatch(input: PatchFields, here: string | undefined): AgentUpdatePatch {
  const cwd = resolveCwd(input.cwd, input.computer, here)
  return {
    ...(input.role !== undefined && { role: input.role }),
    ...(input.name !== undefined && { name: input.name }),
    ...(input.initial !== undefined && { initial: input.initial }),
    ...(input.color !== undefined && { color: input.color }),
    ...(input.group !== undefined && { group: input.group }),
    ...(input.computer !== undefined && { computer: input.computer }),
    ...(input.folders !== undefined && { folders: input.folders }),
    ...(cwd !== undefined && { cwd }),
    ...(input.paused !== undefined && { paused: input.paused }),
    ...(input.budget !== undefined && { budget: input.budget }),
    ...(input.turnsPerHour !== undefined && { turnsPerHour: input.turnsPerHour }),
    ...(input.turnsPerDay !== undefined && { turnsPerDay: input.turnsPerDay }),
    ...(input.tokensPerHour !== undefined && { tokensPerHour: input.tokensPerHour }),
    ...(input.tokensPerDay !== undefined && { tokensPerDay: input.tokensPerDay }),
    ...(input.model !== undefined && { model: input.model }),
    ...(input.effort !== undefined && { effort: input.effort }),
    ...(input.speed !== undefined && { speed: input.speed }),
  }
}

function requestId(given: string | undefined) {
  return given ?? Bun.randomUUIDv7()
}

function notifyTargets(notify: z.output<typeof notifySchema> | undefined, callerId: string | undefined): string[] {
  if (notify === true) return callerId ? [callerId] : []
  if (typeof notify === 'string') return [notify]
  if (Array.isArray(notify)) return [...new Set(notify)]
  return []
}

function waitSignal({ signal, messaged }: McpToolContext) {
  if (signal && messaged) return AbortSignal.any([signal, messaged])
  return signal ?? messaged
}

function parseTimestamp(value: number | string | undefined): number | undefined {
  if (value === undefined) return undefined
  if (typeof value === 'number') return value
  const parsed = Date.parse(value)
  if (Number.isNaN(parsed)) throw new Error(`Invalid updatedAfter timestamp: ${value}`)
  return parsed
}

function parseCursor(cursor: string | undefined): number {
  if (!cursor) return 0
  const offset = Number(cursor)
  if (!Number.isInteger(offset) || offset < 0) throw new Error(`Invalid cursor: ${cursor}`)
  return offset
}

function matchesSearch(agent: AgentSummary, query: string) {
  const needle = query.toLowerCase()
  return [agent.name, agent.id, agent.cwd, agent.group, agent.model].some(field => field?.toLowerCase().includes(needle))
}

async function searchAgents(input: SearchInput, context: McpToolContext) {
  const all = await context.call(agentList, {
    ...(input.role && { role: input.role }),
    ...(input.parent && { parent: input.parent }),
  })
  const after = parseTimestamp(input.updatedAfter)
  const filtered = all
    .filter(agent => {
      if (input.status && agent.status !== input.status) return false
      if (after !== undefined && agent.updated < after) return false
      if (input.query && !matchesSearch(agent, input.query)) return false
      return true
    })
    .toSorted((left, right) => right.updated - left.updated || left.id.localeCompare(right.id))
  const offset = parseCursor(input.cursor)
  const limit = input.limit ?? DEFAULT_SEARCH_LIMIT
  const page = filtered.slice(offset, offset + limit)
  const nextCursor = offset + page.length < filtered.length ? String(offset + page.length) : undefined
  return agentsText(page, filtered.length, nextCursor)
}

async function createAgent(input: CreateInput, context: McpToolContext) {
  const parent = input.parent ?? (isChildRole(input.role) ? context.actor?.id : undefined)
  const payload: AgentCreateInput = {
    ...mutablePatch(input, context.here),
    role: input.role,
    ...(input.purpose && { purpose: input.purpose }),
    ...(parent && { parent }),
  }
  const created = await context.call(agentCreate, payload)
  if (input.prompt === undefined) return `Created agent ${agentLine(created)}`
  const prompt = await promptWithFiles(context.call, input.prompt, input.files, context.here)
  const notify = notifyTargets(input.notify, context.actor?.id)
  const sent = await context.call(agentSend, {
    agentId: created.id,
    prompt,
    ...(input.label && { label: input.label }),
    ...(input.fresh !== undefined && { fresh: input.fresh }),
    ...(notify.length && { notify }),
    clientRequestId: requestId(input.clientRequestId),
  })
  const link = threadLinkNote(created.id, created.name || oneLine(input.prompt, LINK_TITLE_LENGTH))
  return `Created agent ${agentLine(created)}\n${sendText(created.id, sent)}\n${link}`
}

async function sendToAgent(input: SendInput, { call, here, actor }: McpToolContext) {
  const prompt = await promptWithFiles(call, input.prompt, input.files, here)
  const notify = notifyTargets(input.notify, actor?.id)
  const sent = await call(agentSend, {
    agentId: input.agentId,
    prompt,
    ...(input.label && { label: input.label }),
    ...(input.fresh !== undefined && { fresh: input.fresh }),
    ...(notify.length && { notify }),
    clientRequestId: requestId(input.clientRequestId),
  })
  return sendText(input.agentId, sent)
}

function waitTargetIds({ agentId, agentIds }: Pick<WaitInput, 'agentId' | 'agentIds'>): string[] {
  const unique = [...new Set([...(agentId ? [agentId] : []), ...(agentIds ?? [])])]
  if (!unique.length) throw new Error('Missing required field: agentId')
  return unique
}

function duringWaits<Value>(
  orchestrator: Orchestrator | undefined,
  actor: McpToolContext['actor'],
  ids: readonly string[],
  work: () => Promise<Value>,
): Promise<Value> {
  if (!orchestrator || !actor || !ids.length) return work()
  const [head, ...rest] = ids
  return orchestrator.duringWait(actor.id, head!, () => duringWaits(orchestrator, actor, rest, work))
}

async function awaitTargets(
  ids: readonly string[],
  mode: 'any' | 'all',
  input: WaitInput,
  context: McpToolContext,
  timeoutMs: number | undefined,
): Promise<Map<string, AgentWaitResult>> {
  const settled = new Map<string, AgentWaitResult>()
  const signal = waitSignal(context)
  if (signal?.aborted) return settled

  const calls = ids.map(agentId =>
    context.call(
      agentWait,
      {
        agentId,
        ...(input.turn && { turn: input.turn }),
        ...(input.until && { until: input.until }),
        ...(timeoutMs !== undefined && { timeoutMs }),
      },
      { timeout: Infinity },
    ),
  )

  return new Promise<Map<string, AgentWaitResult>>((resolvePromise, rejectPromise) => {
    let finished = false
    let timer: Timer | undefined

    const finish = (outcome: () => void) => {
      if (finished) return
      finished = true
      if (timer !== undefined) clearTimeout(timer)
      signal?.removeEventListener('abort', onStop)
      outcome()
    }

    const onStop = () => finish(() => resolvePromise(settled))

    signal?.addEventListener('abort', onStop, { once: true })
    if (timeoutMs !== undefined) timer = setTimeout(onStop, timeoutMs)

    for (let index = 0; index < ids.length; index++) {
      const agentId = ids[index]!
      calls[index]!.then(
        result => {
          if (finished) return
          settled.set(agentId, result)
          if (mode === 'any' || settled.size === ids.length) {
            finish(() => resolvePromise(settled))
          }
        },
        error => {
          if (finished) return
          finish(() => rejectPromise(error))
        },
      )
    }
  })
}

async function waitForAgent(input: WaitInput, context: McpToolContext, getOrchestrator?: () => Orchestrator | undefined) {
  const ids = waitTargetIds(input)
  const mode = input.mode ?? 'all'
  const timeoutMs = input.timeoutSeconds === undefined ? undefined : input.timeoutSeconds * 1000
  const settled = await duringWaits(getOrchestrator?.(), context.actor, ids, () => awaitTargets(ids, mode, input, context, timeoutMs))
  if (context.signal?.aborted) throw context.signal.reason ?? new Error('Aborted')
  const text = waitResultsText(ids, settled)
  return context.messaged?.aborted ? `${text}\n${messagedNote}` : text
}

function chatOf({ thread, bot }: z.output<typeof compactInput>) {
  const given = [thread, bot].filter((id): id is string => id !== undefined)
  if (given.length !== 1) throw new Error('Give exactly one of thread or bot')
  return { session: given[0]! }
}

function pageText(page: HistoryRead, reading: HistoryReading) {
  const history = historyText(page, reading)
  return page.live ? `${liveText(page.live)}\n\n${history}` : history
}

const agentSearchTool: McpTool<typeof searchInput> = {
  name: 'agent_search',
  description: 'Search and list agents (sorted newest-first, paginated, compact 1-line rows).',
  input: searchInput,
  access: 'read',
  act: () => ({ effect: 'read', uses: 'agents' }),
  group: group.name,
  run: searchAgents,
}

const agentGetTool: McpTool<typeof getInput> = {
  name: 'agent_get',
  description: 'Inspect full details of a single agent (config, model, spend, folders, parent, children).',
  input: getInput,
  access: 'read',
  act: () => ({ effect: 'read', uses: 'agents' }),
  group: group.name,
  async run(input, { call, actor }) {
    const agentId = required(input.agentId || actor?.id, 'agentId')
    const found = await call(agentGet, { agentId })
    return found ? agentDetailText(found) : `No agent ${agentId}.`
  },
}

const agentCreateTool: McpTool<typeof createInput> = {
  name: 'agent_create',
  description:
    'Create a thread, bot, or subagent, optionally sending its first prompt. Always pass notify explicitly when prompt is provided (no default: false, true, or target agent ids).',
  input: createInput,
  access: 'operate',
  act: () => ({ effect: 'run', uses: 'agents' }),
  group: group.name,
  run: createAgent,
}

const agentSendTool: McpTool<typeof sendInput> = {
  name: 'agent_send',
  description:
    'Send a message to an existing agent. Always pass notify explicitly (false for no callback, true for yourself, or target agent ids); child agents should not call agent_send to their parent.',
  input: sendInput,
  access: 'operate',
  act: () => ({ effect: 'run', uses: 'agents' }),
  group: group.name,
  run: sendToAgent,
}

const agentUpdateTool: McpTool<typeof updateInput> = {
  name: 'agent_update',
  description: 'Update an agent configuration, role, model, budget, caps, or paused state.',
  input: updateInput,
  access: 'operate',
  act: () => ({ effect: 'run', uses: 'agents' }),
  group: group.name,
  async run(input, context) {
    const agentId = required(input.agentId ?? context.actor?.id, 'agentId')
    const updated = await context.call(agentUpdate, { agentId, patch: mutablePatch(input, context.here) })
    return `Updated agent ${agentLine(updated)}`
  },
}

function createAgentWaitTool(getOrchestrator?: () => Orchestrator | undefined): McpTool<typeof waitInput> {
  return {
    name: 'agent_wait',
    description:
      'Wait for one or more agents to finish or need attention. Do not use agent_wait in normal bot work: start child agents and reply to the user right away with what you kicked off and their links instead of blocking.',
    input: waitInput,
    access: 'operate',
    act: () => ({ effect: 'read', uses: 'agents' }),
    group: group.name,
    run: (input, context) => waitForAgent(input, context, getOrchestrator),
  }
}

const agentStopTool: McpTool<typeof stopInput> = {
  name: 'agent_stop',
  description: 'Stop a running turn on an agent.',
  input: stopInput,
  access: 'operate',
  act: () => ({ effect: 'run', uses: 'agents' }),
  group: group.name,
  async run({ agentId, turn }, { call }) {
    return stopText(agentId, await call(agentStop, { agentId, ...(turn && { turn }) }))
  },
}

const agentDeleteTool: McpTool<typeof deleteInput> = {
  name: 'agent_delete',
  description: 'Delete an agent permanently.',
  input: deleteInput,
  access: 'operate',
  act: () => ({ effect: 'delete', uses: 'agents' }),
  group: group.name,
  async run({ agentId }, { call }) {
    return (await call(agentDelete, { agentId })) ? `Deleted agent ${agentId}.` : `No agent ${agentId}.`
  },
}

const compactTool: McpTool<typeof compactInput> = {
  name: 'chat_compact',
  description: "Compact an idle thread's or bot's chat now by summarizing its earlier conversation.",
  input: compactInput,
  feature: 'compaction',
  access: 'operate',
  group: group.name,
  run: async (input, { call }) => compactText(await call(contextCompact, chatOf(input), { timeout: compactTimeoutMs })),
}

const historyTool: McpTool<typeof historyInput> = {
  name: 'history_read',
  description: 'Read or search the history of a thread, a bot, or with neither your own, including what compaction or a model switch dropped.',
  input: historyInput,
  access: 'read',
  run: async ({ thread, bot, item, offset, ...reading }, { call }) => {
    const conversation = { ...(thread !== undefined && { session: thread }), ...(bot !== undefined && { bot }) }
    return item === undefined
      ? pageText(await call(historyRead, { ...conversation, ...reading }), reading)
      : itemText(await call(itemRead, { ...conversation, item, offset }))
  },
}

function createThreadTools(getOrchestrator?: () => Orchestrator | undefined): McpTool[] {
  return [
    agentSearchTool,
    agentGetTool,
    agentCreateTool,
    agentSendTool,
    agentUpdateTool,
    createAgentWaitTool(getOrchestrator),
    agentStopTool,
    agentDeleteTool,
    compactTool,
    historyTool,
  ]
}

const threadTools: McpTool[] = createThreadTools()

export {
  agentCreateTool,
  agentDeleteTool,
  agentGetTool,
  agentSearchTool,
  agentSendTool,
  agentStopTool,
  agentUpdateTool,
  compactTool,
  createAgentWaitTool,
  createThreadTools,
  group,
  historyTool,
  threadTools,
}
