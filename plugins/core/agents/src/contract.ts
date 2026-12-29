import { head, lengthError, oneLine } from '@sand/util'
import type { Effort, Speed } from '@sand/accounts/contract'
import { linkLabels, promptContent, promptInput, saidText, type Prompt, type Session } from '@sand/chats/contract'
import type { Conversation, SendResult, WaitReason, WaitUntil } from '@sand/engine/contract'
import { helloField, request, schema, type, wireEvent } from '@sand/host-hub/contract'
import { capKeys, type CapKey, type Caps, type Hold, type Limit, stopsWork } from './metering/meter'
import { type Role, subagentPurposes } from '@sand/model/contract'
import { event, service } from 'drydock'
import type { z } from 'zod'

type AgentRole = (typeof agentRoles)[number]
type TopLevelAgentRole = (typeof topLevelRoles)[number]
type MemoryAgentRole = (typeof memoryRoles)[number]
type PersistentAgentRole = (typeof persistentRoles)[number]
type ChildAgentRole = (typeof childRoles)[number]
type BotColor = (typeof botColors)[number]
type ChosenComputer = 'own' | 'this-pc' | `pc:${string}`
type Computer = 'none' | ChosenComputer
type AgentStatus = (typeof agentStatuses)[number]
type AgentCap = CapKey
type AgentCaps = Caps
type AgentHold = Hold
type AgentLimit = Limit

interface AgentSettings {
  model: string | null
  effort: Effort | null
  speed: Speed | null
}

interface LastLine {
  entry: string
  role: 'user' | 'assistant'
  text: string
  at: number
  gist?: string
}

interface Agent extends Record<AgentCap, number | null>, AgentSettings {
  id: string
  role: AgentRole
  parent?: string
  name: string
  initial: string
  color: BotColor
  group?: string
  computer: Computer
  folders: string[]
  cwd?: string
  paused: boolean
  budget: number | null
  created: number
  updated: number
}

interface ActiveDescendantSummary {
  busySince?: number
  id: string
  name: string
  role: ChildAgentRole
  parent: string
  status: AgentStatus
  waiting?: WaitReason['kind']
}

interface AgentChildSummary {
  busySince?: number
  id: string
  role: ChildAgentRole
  parent: string
  name: string
  initial: string
  color: BotColor
  status: AgentStatus
  waiting?: WaitReason['kind']
  paused: boolean
  spent: number
  last?: LastLine
  created: number
  updated: number
  talked: number
  finishedAt?: number
  activeDescendants?: number
  waitingDescendants?: number
  activeDescendantList?: ActiveDescendantSummary[]
}

interface AgentSummary extends Agent {
  spent: number
  spentOwn: number
  status: AgentStatus
  waiting?: WaitReason['kind']
  hold?: AgentHold
  limit?: AgentLimit
  last?: LastLine
  talked: number
  activeChildren: AgentChildSummary[]
  recentChildren: AgentChildSummary[]
  childCount: number
  activeDescendants?: number
  activeSubagents?: number
  activeJobs?: number
  waitingDescendants?: number
  busySince?: number
}

interface AgentDetails {
  agent: AgentSummary
  activeChildren: AgentChildSummary[]
  recentChildren: AgentChildSummary[]
  childCount: number
}

interface AgentWaitResult {
  agentId: string
  status: AgentStatus
  waiting?: WaitReason
  reply?: string
  error?: string
}

type AgentCreateInput = z.output<ReturnType<typeof agentCreateInput>>
type AgentUpdatePatch = z.output<ReturnType<typeof agentUpdatePatch>>
type AgentSendInput = z.output<ReturnType<typeof agentSendInput>>

interface AgentSendOptions extends Omit<AgentSendInput, 'agentId' | 'prompt'> {
  from?: string
}

interface AgentNotify {
  requestId: string
  thread: string
  targets: string[]
  turn?: string
}

interface ChildPage {
  cursor?: string
  limit?: number
}

interface Agents {
  list(filter?: { role?: AgentRole; parent?: string; overview?: boolean }): AgentSummary[]
  get(agentId: string): AgentSummary | undefined
  create(input: AgentCreateInput): AgentSummary
  update(agentId: string, patch: AgentUpdatePatch): AgentSummary
  remove(agentId: string): Promise<boolean>
  send(agentId: string, prompt: Prompt, options?: AgentSendOptions): Promise<SendResult>
  stop(agentId: string, turn?: string): boolean
  wait(agentId: string, options?: { turn?: string; until?: WaitUntil; timeoutMs?: number }, signal?: AbortSignal): Promise<AgentWaitResult>
  children(agentId: string, role?: ChildAgentRole, page?: ChildPage): AgentChildSummary[]
  details(agentId: string): AgentDetails | undefined
  discover(agentId: string): AgentSummary[]
  canMessage(fromId: string, toId: string): boolean
}

const agentRoles = ['thread', 'bot', 'sub'] as const
const topLevelRoles = ['bot', 'thread'] as const
const memoryRoles = ['bot'] as const
const persistentRoles = ['bot'] as const
const childRoles = ['sub'] as const
const botColors = ['gold', 'sky', 'orange', 'green', 'red', 'grey'] as const
const agentStatuses = ['idle', 'working', 'waiting', 'failed'] as const
const agentCaps = capKeys
const RECENT_CHILDREN_LIMIT = 4
const MAX_AGENT_HOPS = 10

const MAX_NAME_LENGTH = 60

function subagentName(prompt: Prompt, label?: string) {
  const task = label || saidText({ role: 'user', content: promptContent(prompt) })
  return head(oneLine(linkLabels(task)), MAX_NAME_LENGTH).trimEnd()
}

const agentNameSchema = schema(z => z.string().trim().min(1).max(MAX_NAME_LENGTH, { error: lengthError }))
const agentRoleSchema = schema(z => z.enum(agentRoles, { error: issue => issue.input === undefined ? 'Required. Choose thread, bot, or sub.' : undefined }))
const topLevelRoleSchema = schema(z => z.enum(topLevelRoles))
const childRoleSchema = schema(z => z.enum(childRoles))
const botColorSchema = schema(z => z.enum(botColors))
const computerSchema = schema(z => z.union([z.enum(['none', 'own', 'this-pc']), z.templateLiteral(['pc:', z.string().min(1)])]))
const turnCapSchema = schema(z => z.number().int().min(0).max(100_000).nullable())
const tokenCapSchema = schema(z => z.number().int().min(0).max(1_000_000_000_000).nullable())

const agentMutableFields = schema(z =>
  z.object({
    role: agentRoleSchema(z),
    name: agentNameSchema(z),
    initial: z.string().trim().min(1).max(2),
    color: botColorSchema(z),
    group: z.string().trim().min(1).max(60).nullable(),
    computer: computerSchema(z),
    folders: z.array(z.string().min(1)),
    cwd: z.string().trim().min(1).nullable(),
    paused: z.boolean(),
    budget: z.number().positive().max(1_000_000).nullable(),
    turnsPerHour: turnCapSchema(z),
    turnsPerDay: turnCapSchema(z),
    tokensPerHour: tokenCapSchema(z),
    tokensPerDay: tokenCapSchema(z),
    model: z.string().trim().min(1).nullable(),
    effort: z.string().trim().min(1).nullable(),
    speed: z.enum(['normal', 'fast']).nullable(),
  }),
)

const agentCreateInput = schema(z =>
  agentMutableFields(z)
    .partial()
    .extend({
      id: z.uuid().optional(),
      role: agentRoleSchema(z),
      purpose: z.enum(subagentPurposes).optional(),
      parent: z.string().min(1).optional(),
    }),
)

const agentUpdatePatch = schema(z => agentMutableFields(z).partial())

const agentSendInput = schema(z =>
  z.object({
    agentId: z.string().min(1),
    prompt: promptInput(z),
    origin: z.literal('mcp').optional(),
    label: z.string().trim().min(1).optional(),
    fresh: z.boolean().optional(),
    clientRequestId: z.string().min(1).optional(),
    notify: z.array(z.string().min(1)).optional(),
  }),
)

const agentWaitInput = schema(z =>
  z.object({
    agentId: z.string().min(1),
    turn: z.string().min(1).optional(),
    until: z.enum(['end', 'attention']).optional(),
    timeoutMs: z.number().int().positive().optional(),
  }),
)

const agentList = request('agent.list', {
  input: z =>
    z.object({
      role: agentRoleSchema(z).optional(),
      parent: z.string().min(1).optional(),
    }),
  output: type<AgentSummary[]>(),
  callers: 'any',
})

const agentGet = request('agent.get', {
  input: z => z.object({ agentId: z.string().min(1) }),
  output: type<AgentSummary | undefined>(),
  callers: 'any',
})

const agentCreate = request('agent.create', {
  input: agentCreateInput,
  output: type<AgentSummary>(),
  callers: 'any',
})

const agentUpdate = request('agent.update', {
  input: z => z.object({ agentId: z.string().min(1), patch: agentUpdatePatch(z) }),
  output: type<AgentSummary>(),
  callers: 'any',
})

const agentDelete = request('agent.delete', {
  input: z => z.object({ agentId: z.string().min(1) }),
  output: type<boolean>(),
  callers: 'any',
})

const agentSend = request('agent.send', {
  input: agentSendInput,
  output: type<SendResult>(),
  callers: 'any',
})

const agentStop = request('agent.stop', {
  input: z => z.object({ agentId: z.string().min(1), turn: z.string().min(1).optional() }),
  output: type<boolean>(),
  callers: 'any',
})

const agentWait = request('agent.wait', {
  input: agentWaitInput,
  output: type<AgentWaitResult>(),
  callers: 'any',
})

const agentChildren = request('agent.children', {
  input: z => z.object({
    agentId: z.string().min(1),
    role: childRoleSchema(z).optional(),
    cursor: z.string().min(1).optional(),
    limit: z.number().int().min(1).max(100).optional(),
  }),
  output: type<AgentChildSummary[]>(),
  callers: 'any',
})

const agentDetails = request('agent.details', {
  input: z => z.object({ agentId: z.string().min(1) }),
  output: type<AgentDetails | undefined>(),
  callers: 'any',
})

const agentsChangeWire = wireEvent<AgentSummary[]>('agents.change')
const agentChangeWire = wireEvent<AgentSummary>('agent.change')
const agentRemoveWire = wireEvent<string>('agent.remove')
const helloAgents = helloField<AgentSummary[]>('agents')

interface AgentMeta {
  name?: string
  depth: number
  tools?: string[]
  role?: Role
}

interface AgentLimits {
  child(parent: Session | undefined, name?: string, tools?: string[]): AgentMeta
  give(session: Session, meta: AgentMeta): void
  covers(caller: Session, target: Session): boolean
  meta(conversation: Conversation): AgentMeta | undefined
  rolePrompt(session: Pick<Session, 'cwd' | 'project'>, name: string): Promise<string | undefined>
}

const agents = service<Agents>('agents')
const agentLimits = service<AgentLimits>('agentLimits')
const agentChange = event<(agent: AgentSummary) => void>('agent.change')
const agentNotify = event<(registration: AgentNotify) => void>('agent.notify')
const agentRemove = event<(id: string) => void>('agent.remove')

function isTopLevel(role: AgentRole): role is TopLevelAgentRole {
  return role === 'bot' || role === 'thread'
}

function hasMemory(role: AgentRole): role is MemoryAgentRole {
  return role === 'bot'
}

function isPersistent(role: AgentRole): role is PersistentAgentRole {
  return role === 'bot'
}

function isChildRole(role: AgentRole): role is ChildAgentRole {
  return role === 'sub'
}

function freshColor(taken: Pick<Agent, 'color'>[]): BotColor {
  const uses = (color: BotColor) => taken.filter(agent => agent.color === color).length
  return botColors.reduce((best, color) => (uses(color) < uses(best) ? color : best))
}

export {
  MAX_AGENT_HOPS,
  RECENT_CHILDREN_LIMIT,
  agentCaps,
  agentChange,
  agentChangeWire,
  agentChildren,
  agentCreate,
  agentCreateInput,
  agentDelete,
  agentDetails,
  agentGet,
  agentLimits,
  agentList,
  agentNotify,
  agentRemove,
  agentRemoveWire,
  agentNameSchema,
  subagentName,
  agentRoleSchema,
  agentRoles,
  agentSend,
  agentSendInput,
  agentStatuses,
  agentStop,
  agentUpdate,
  agentUpdatePatch,
  agentWait,
  agentWaitInput,
  agents,
  agentsChangeWire,
  botColorSchema,
  botColors,
  childRoleSchema,
  childRoles,
  computerSchema,
  freshColor,
  hasMemory,
  helloAgents,
  isChildRole,
  isPersistent,
  isTopLevel,
  memoryRoles,
  persistentRoles,
  stopsWork,
  topLevelRoleSchema,
  topLevelRoles,
  type ActiveDescendantSummary,
  type Agent,
  type AgentCap,
  type AgentCaps,
  type AgentChildSummary,
  type AgentCreateInput,
  type AgentDetails,
  type AgentHold,
  type AgentLimit,
  type AgentLimits,
  type AgentMeta,
  type AgentNotify,
  type AgentRole,
  type AgentSendInput,
  type AgentSendOptions,
  type AgentSettings,
  type AgentStatus,
  type AgentSummary,
  type AgentUpdatePatch,
  type AgentWaitResult,
  type Agents,
  type BotColor,
  type ChildAgentRole,
  type ChildPage,
  type ChosenComputer,
  type Computer,
  type LastLine,
  type MemoryAgentRole,
  type PersistentAgentRole,
  type TopLevelAgentRole,
}
