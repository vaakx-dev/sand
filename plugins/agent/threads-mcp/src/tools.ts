import {
  agentCreate,
  type AgentCreateInput,
  agentDelete,
  agentList,
  agentRoleSchema,
  agentSend,
  agentStop,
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
import { historyRead, type HistoryRead, itemRead, liveText, type Orchestrator } from '@sand/orchestrator/contract'
import { messagedNote } from '@sand/tools/contract'
import { oneLine } from '@sand/util'
import { isAbsolute, resolve } from 'node:path'
import { z } from 'zod'
import { agentLine, agentsText, compactText, sendText, stopText, waitResultsText } from './text'

type AgentInput = z.output<typeof agentInput>

const ACTIONS = ['list', 'create', 'send', 'update', 'stop', 'delete', 'wait'] as const
const READ_ACTIONS = new Set<AgentInput['action']>(['list', 'wait'])
const LINK_TITLE_LENGTH = 60
const NOTIFY_REQUIRED_MESSAGE =
  'notify is required when sending a prompt (no default). Explicitly pass false for no callback, true to notify yourself, or one or more target agent ids.'

const group: McpGroup = {
  name: 'agents',
  label: 'Agents',
  summary: 'list, create, message, update, stop, delete and wait for agents',
}

const agentInput = z.object({
  action: z.enum(ACTIONS).describe('The agent operation to perform'),
  agentId: z.string().min(1).optional().describe('Target agent id (defaults to yourself on update)'),
  agentIds: z.array(z.string().min(1)).min(1).optional().describe('Target agent ids for waiting on multiple agents'),
  role: agentRoleSchema(z).optional().describe('Agent role (filter on list, required on create, or change role on update)'),
  parent: z.string().min(1).optional().describe('Parent agent id (filter on list, or parent for child roles on create)'),
  name: z.string().trim().min(1).max(60).optional().describe('Agent display name'),
  initial: z.string().trim().min(1).max(2).optional().describe('Avatar initial (1-2 characters)'),
  color: botColorSchema(z).optional().describe('Avatar color'),
  group: z.string().trim().min(1).max(60).nullable().optional().describe('Sidebar group name, or null to clear'),
  computer: computerSchema(z).optional().describe('Execution environment: none, own, this-pc, or pc:<name>'),
  folders: z.array(z.string().min(1)).optional().describe('Saved folder ids attached to the agent'),
  cwd: z.string().trim().min(1).nullable().optional().describe('Working folder path, or null to clear'),
  paused: z.boolean().optional().describe('Pause or resume the agent'),
  budget: z.number().positive().max(1_000_000).nullable().optional().describe('Monthly spend limit in USD, or null for none'),
  turnsPerHour: z.number().int().min(0).max(100_000).nullable().optional().describe('Max turns per hour; 0 disables any global cap, null uses default (unlimited unless configured globally)'),
  turnsPerDay: z.number().int().min(0).max(100_000).nullable().optional().describe('Max turns per day; 0 disables any global cap, null uses default (unlimited unless configured globally)'),
  tokensPerHour: z.number().int().min(0).max(1_000_000_000_000).nullable().optional().describe('Max non-cached tokens per hour; 0 disables any global cap, null uses default (unlimited unless configured globally)'),
  tokensPerDay: z.number().int().min(0).max(1_000_000_000_000).nullable().optional().describe('Max non-cached tokens per day; 0 disables any global cap, null uses default (unlimited unless configured globally)'),
  model: z.string().trim().min(1).nullable().optional().describe('Model id or name, or null for default'),
  effort: z.string().trim().min(1).nullable().optional().describe('Reasoning effort, or null for default'),
  speed: z.enum(['normal', 'fast']).nullable().optional().describe('Speed mode, or null for default'),
  prompt: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Message to send (required for send, optional first message on create). Include only the goal, done criteria, and facts that change execution; omit unrelated chat history and closed discussions.',
    ),
  files: filesInput(z),
  label: z.string().trim().min(1).optional().describe('Short label for the turn'),
  fresh: z.boolean().optional().describe('Run with earlier chat omitted'),
  notify: z
    .union([z.boolean(), z.string().min(1), z.array(z.string().min(1))])
    .optional()
    .describe('Required when sending a prompt (action "send", or "create" with prompt); no default. Pass false for no callback, true to notify yourself, or one or more agent ids.'),
  clientRequestId: z.string().min(1).optional().describe('Unique idempotency key for send'),
  turn: z.string().min(1).optional().describe('Turn id for stop or wait'),
  until: z.enum(['end', 'attention']).optional().describe('Wait until done (end) or also when waiting on the user (attention)'),
  mode: z.enum(['any', 'all']).optional().describe('Wait mode when multiple agents are given: any (return on first completion) or all (default, wait for all)'),
  timeoutSeconds: z.number().int().positive().optional().describe('Optional wait timeout in seconds; omit to wait indefinitely'),
}).superRefine((data, ctx) => {
  const sendsPrompt = data.action === 'send' || (data.action === 'create' && data.prompt !== undefined)
  if (sendsPrompt && data.notify === undefined) {
    ctx.addIssue({ code: 'custom', path: ['notify'], message: NOTIFY_REQUIRED_MESSAGE })
  }
})

const compactInput = z.object({
  thread: z.string().optional().describe('A thread id'),
  bot: z.string().optional().describe('A bot id'),
  project: z.string().optional().describe('A project id'),
})

const historyInput = z.object({
  thread: z.string().optional().describe('A thread id'),
  bot: z.string().optional().describe('A bot id'),
  ...historyReading(z).shape,
  ...historyItem(z).shape,
})

function required<Value>(value: Value | undefined, field: string): Value {
  if (value === undefined) throw new Error(`Missing required field: ${field}`)
  return value
}

function resolveCwd(cwd: string | null | undefined, computer: AgentInput['computer'], here: string | undefined) {
  if (cwd === undefined || cwd === null) return cwd
  if (!here || computer?.startsWith('pc:') || isAbsolute(cwd) || cwd.startsWith('~')) return cwd
  return resolve(here, cwd)
}

function mutablePatch(input: AgentInput, here: string | undefined): AgentUpdatePatch {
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

function notifyTargets(notify: AgentInput['notify'], callerId: string | undefined): string[] {
  if (notify === true) return callerId ? [callerId] : []
  if (typeof notify === 'string') return [notify]
  if (Array.isArray(notify)) return [...new Set(notify)]
  return []
}

function waitSignal({ signal, messaged }: McpToolContext) {
  if (signal && messaged) return AbortSignal.any([signal, messaged])
  return signal ?? messaged
}

async function createAgent(input: AgentInput, context: McpToolContext) {
  const role = required(input.role, 'role')
  const parent = input.parent ?? (isChildRole(role) ? context.actor?.id : undefined)
  const payload: AgentCreateInput = {
    ...mutablePatch(input, context.here),
    role,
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

async function sendToAgent(input: AgentInput, { call, here, actor }: McpToolContext) {
  const agentId = required(input.agentId, 'agentId')
  const prompt = await promptWithFiles(call, required(input.prompt, 'prompt'), input.files, here)
  const notify = notifyTargets(input.notify, actor?.id)
  const sent = await call(agentSend, {
    agentId,
    prompt,
    ...(input.label && { label: input.label }),
    ...(input.fresh !== undefined && { fresh: input.fresh }),
    ...(notify.length && { notify }),
    clientRequestId: requestId(input.clientRequestId),
  })
  return sendText(agentId, sent)
}

function waitTargetIds({ agentId, agentIds }: Pick<AgentInput, 'agentId' | 'agentIds'>): string[] {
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
  input: AgentInput,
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

async function waitForAgent(input: AgentInput, context: McpToolContext, getOrchestrator?: () => Orchestrator | undefined) {
  const ids = waitTargetIds(input)
  const mode = input.mode ?? 'all'
  const timeoutMs = input.timeoutSeconds === undefined ? undefined : input.timeoutSeconds * 1000
  const settled = await duringWaits(getOrchestrator?.(), context.actor, ids, () => awaitTargets(ids, mode, input, context, timeoutMs))
  if (context.signal?.aborted) throw context.signal.reason ?? new Error('Aborted')
  const text = waitResultsText(ids, settled)
  return context.messaged?.aborted ? `${text}\n${messagedNote}` : text
}

async function runAgent(input: AgentInput, context: McpToolContext, getOrchestrator?: () => Orchestrator | undefined) {
  switch (input.action) {
    case 'list':
      return agentsText(
        await context.call(agentList, {
          ...(input.role && { role: input.role }),
          ...(input.parent && { parent: input.parent }),
        }),
      )
    case 'create':
      return createAgent(input, context)
    case 'send':
      return sendToAgent(input, context)
    case 'update': {
      const agentId = required(input.agentId ?? context.actor?.id, 'agentId')
      const updated = await context.call(agentUpdate, { agentId, patch: mutablePatch(input, context.here) })
      return `Updated agent ${agentLine(updated)}`
    }
    case 'stop': {
      const agentId = required(input.agentId, 'agentId')
      return stopText(agentId, await context.call(agentStop, { agentId, ...(input.turn && { turn: input.turn }) }))
    }
    case 'delete': {
      const agentId = required(input.agentId, 'agentId')
      return (await context.call(agentDelete, { agentId })) ? `Deleted agent ${agentId}.` : `No agent ${agentId}.`
    }
    case 'wait':
      return waitForAgent(input, context, getOrchestrator)
  }
}

function chatOf({ thread, bot, project }: z.output<typeof compactInput>) {
  const given = [thread, bot, project].filter((id): id is string => id !== undefined)
  if (given.length !== 1) throw new Error('Give exactly one of thread, bot or project')
  return { session: given[0]! }
}

function pageText(page: HistoryRead, reading: HistoryReading) {
  const history = historyText(page, reading)
  return page.live ? `${liveText(page.live)}\n\n${history}` : history
}

function createAgentTool(getOrchestrator?: () => Orchestrator | undefined): McpTool<typeof agentInput> {
  return {
    name: 'agent',
    description:
      'List, create, message, update, stop, delete, or wait for agents. Do not use action "wait" in normal bot or project agent work: start child agents and reply to the user right away with what you kicked off and their links instead of blocking. Always pass notify explicitly on action "send" and on action "create" with a prompt (no default: false for no callback, true for yourself, or target agent ids); child agents should not call action "send" to their parent.',
    input: agentInput,
    access: 'operate',
    act: ({ action }) => ({ effect: READ_ACTIONS.has(action) ? 'read' : 'run', uses: 'agents' }),
    group: group.name,
    run: (input, context) => runAgent(input, context, getOrchestrator),
  }
}

const agentTool = createAgentTool()

const compactTool: McpTool<typeof compactInput> = {
  name: 'chat_compact',
  description: "Compact an idle thread's, bot's or project's chat now by summarizing its earlier conversation.",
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
  return [createAgentTool(getOrchestrator), compactTool, historyTool]
}

const threadTools: McpTool[] = createThreadTools()

export { agentTool, createThreadTools, group, threadTools }
