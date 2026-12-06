import { type HistoryItem, type HistoryItemPage, type HistoryPage, type HistoryReading, historyReading, notificationText, type Prompt, promptInput, type Session, threadLinkNote } from '@sand/chats/contract'
import { type ConversationRef, type Owner, priorities } from '@sand/engine/contract'
import { type Actor, helloField, request, type Request, schema, type, wireEvent } from '@sand/host-hub/contract'
import { type Priority, type SendResult, type TurnOrigin, type TurnStatus, type WaitReason, type WaitUntil } from '@sand/turns-contract/contract'
import { type Role, roles, type SessionSettings, sessionSettings, type SettingsPatch } from '@sand/model/contract'
import { duration, errorMessage, plurals, timestamp } from '@sand/util'
import { type Dispose, event, service } from 'drydock'

export const outsideOrigins = ['cli', 'mcp'] as const

export const pendingActions = ['withdraw', 'hold', 'release'] as const

export type PendingAction = (typeof pendingActions)[number]

const actorOrigins: Record<Actor['owner'], TurnOrigin> = { thread: 'agent', bot: 'bot', project: 'project' }

export const originOf = (actor: Actor | undefined, outside: TurnOrigin) => (actor ? actorOrigins[actor.owner] : outside)

export type ThreadStatus = TurnStatus | 'idle'

export interface ThreadState {
  thread: string
  turn?: string
  status: ThreadStatus
  waiting?: WaitReason
  reply?: string
  error?: string
}

export type Sent = SendResult & { thread: string }

export type { HistoryItem }

type Named = Partial<Record<Owner, string>>

export interface LiveTool {
  name: string
  since: number
}

export interface LiveTurn {
  status: 'running' | 'waiting'
  since: number
  tools: LiveTool[]
}

export interface Live {
  turn?: LiveTurn
  subagents: number
  background: number
}

export type HistoryRead = Named & HistoryPage & { live?: Live }

export type ItemRead = Named & HistoryItemPage

export interface AgentMeta {
  name?: string
  depth: number
  tools?: string[]
  role?: Role
}

export type Starter = ConversationRef & { pc?: string }

export interface RemoteThread {
  thread: string
  pc: string
}

export interface SubagentStart {
  call: string
  limits: AgentMeta
  pc?: string
}

export interface StartInput {
  cwd?: string
  project?: string
  quick?: true
  prompt: Prompt
  label?: string
  title?: string
  model?: string
  effort?: string
  speed?: SessionSettings['speed']
  worktree?: boolean
  branch?: string
  base?: string
  origin: TurnOrigin
  clientRequestId: string
  from?: Starter
  subagent?: SubagentStart
}

export interface Notice {
  text: string
  clientRequestId: string
  asks?: true
}

export interface Report {
  thread: string
  label: string
  status: TurnStatus
  at: number
  result: string
}

const outcomes: Partial<Record<TurnStatus, string>> = { completed: 'done', interrupted: 'cancelled' }

export const reportOf = ({ thread, label, status, at, result }: Report) =>
  notificationText({ from: 'thread', id: thread, kind: 'thread', label, status: outcomes[status] ?? 'failed', at, result, link: threadLinkNote(thread, label) })

const OWNER_NAMES: Record<Owner, string> = { thread: 'Thread', bot: 'Bot', project: 'Project' }

const STATUS_TEXT: Record<ThreadStatus, string> = {
  running: 'is still running',
  waiting: 'waits on the user',
  completed: 'completed',
  interrupted: 'was interrupted',
  failed: 'failed',
  lost: 'lost its turn',
  idle: 'is idle',
}

const WAIT_TEXT: Record<WaitReason['kind'], string> = { question: 'It asks', permission: 'It needs permission', secret: 'It needs a secret' }

const sentAction = (sent: Sent) => {
  switch (sent.disposition) {
    case 'started':
      return `started turn ${sent.turn}`
    case 'steered':
      return `gets it in its running turn, as pending ${sent.pending}`
    case 'queued':
      return `gets it after its running turn, as pending ${sent.pending}`
  }
}

export const sentText = (sent: Sent, owner: Owner) => `${OWNER_NAMES[owner]} ${sent.thread} ${sentAction(sent)}.`

export const stateText = ({ thread, turn, status, waiting, reply, error }: ThreadState, owner: Owner) => {
  const head = `${OWNER_NAMES[owner]} ${thread} ${STATUS_TEXT[status]}${turn ? ` (turn ${turn})` : ''}.`
  const asks = waiting && `${WAIT_TEXT[waiting.kind]}: ${waiting.title}`
  const failed = error && `Error: ${error}`
  const lines = [head, asks, failed].filter(Boolean).join('\n')
  return reply ? `${lines}\n\n${reply}` : lines
}

const LIVE_TURN_TEXT: Record<LiveTurn['status'], string> = { running: 'running', waiting: 'waiting on the user' }

const lasting = (since: number, now: number) => `for ${duration(now - since)}`

const liveTurnText = ({ status, since, tools }: LiveTurn, now: number) =>
  [`${LIVE_TURN_TEXT[status]} ${lasting(since, now)} (since ${timestamp(since)})`, ...tools.map(tool => `in ${tool.name} ${lasting(tool.since, now)}`)].join(', ')

const workText = ({ subagents, background }: Live) => {
  const counts = plurals({ subagent: subagents, 'background command': background })
  return counts && `${counts} running`
}

export const liveText = (live: Live) => {
  const turn = live.turn ? liveTurnText(live.turn, Date.now()) : 'idle'
  return `Now: ${[turn, workText(live)].filter(Boolean).join('; ')}`
}

export interface SendInput {
  prompt: Prompt
  label?: string
  settings?: SettingsPatch
  origin: TurnOrigin
  priority?: Priority
  clientRequestId: string
  from?: ConversationRef
}

export interface OwnerKind {
  label(id: string): string | undefined
  project?(id: string): string | undefined
}

export interface Hierarchy {
  parentOf?(ref: ConversationRef): ConversationRef | undefined
  hasChildren?(ref: ConversationRef): boolean
  actingOf?(ref: ConversationRef): ConversationRef | undefined
}

export interface Working {
  subagents: number[]
  background: number[]
}

export interface Orchestrator {
  start(input: StartInput, adopt?: (session: Session) => void): Promise<Sent>
  send(thread: string, input: SendInput): Promise<Sent>
  wait(thread: string, until: WaitUntil, signal: AbortSignal): Promise<ThreadState>
  duringWait<T>(by: ConversationRef, thread: string, work: () => Promise<T>): Promise<T>
  answer(thread: string, by: ConversationRef, signal: AbortSignal): Promise<ThreadState>
  ask(thread: string, question: string, id: string): Promise<void>
  reply(thread: string, input: SendInput): Promise<Sent>
  read(conversation: ConversationRef, reading: HistoryReading, reader?: ConversationRef): HistoryRead
  item(conversation: ConversationRef, item: string, offset?: number): ItemRead
  starterOf(thread: string): ConversationRef | undefined
  elsewhere(starter: string): RemoteThread[]
  started(owner: Owner): Record<string, string>
  sign(prompt: Prompt, from: ConversationRef | undefined): Prompt
  label(conversation: ConversationRef): string | undefined
  owner(owner: Owner, kind: OwnerKind): Dispose
  hierarchy(provider: Hierarchy): Dispose
  parentOf(conversation: ConversationRef): ConversationRef | undefined
  hasChildren(conversation: ConversationRef): boolean
  actingOf(conversation: ConversationRef): ConversationRef | undefined
  working(starter: string): Working
}

export const orchestrator = service<Orchestrator>('orchestrator')

export interface AgentLimits {
  child(parent: Session | undefined, name?: string, tools?: string[]): AgentMeta
  give(session: Session, meta: AgentMeta): void
  covers(caller: Session, target: Session): boolean
}

export const agentLimits = service<AgentLimits>('agentLimits')

export const subagentStarted = event<(subagent: string, starter: ConversationRef) => void>('subagent.started')

export const workingChange = event<(starter: string) => void>('working.change')

export type Outgoing = { kind: 'send'; prompt: Prompt; priority?: Priority } | { kind: 'refused'; reason: string }

export const startRefusal = event<(from: Actor) => string | undefined>('thread.start.refusal')

export const reachRefusal = event<(from: Actor, to: string) => string | undefined>('thread.reach.refusal')

export const messageOut = event<(message: Outgoing, from: Actor, to: string) => Outgoing>('thread.message.out')

export const workingReport = wireEvent<[starter: string, subagents: number[]]>('working.report')

export const helloWorking = helloField<Record<string, number[]>>('working')

export interface ThreadRow {
  thread: string
  title: string
  cwd: string
  project: string | null
  updated: number
  status: ThreadStatus
  pinned: boolean
  archived: boolean
  snoozed?: number
  pc?: string
}

export const failureCodes = ['not_found', 'invalid_request', 'unavailable', 'denied', 'failed'] as const

export type FailureCode = (typeof failureCodes)[number]

export interface Failure {
  code: FailureCode
  message: string
}

export const failure = (code: FailureCode, message: string) => new Error(`${code}: ${message}`)

export const failureOf = (error: unknown): Failure => {
  const message = errorMessage(error)
  const code = failureCodes.find(candidate => message.startsWith(`${candidate}: `))
  return code ? { code, message: message.slice(code.length + 2) } : { code: 'failed', message }
}

export const waitLimit = 25_000
export const readLimit = 200

const place = 'thread'
const callers = 'any'
const session = schema(z => z.object({ session: z.string() }))
const prompt = schema(z => promptInput(z).refine(given => given.length > 0, 'Write a message'))
const origin = schema(z => z.enum(['user', ...outsideOrigins, 'agent', 'bot', 'project']))
const clientRequestId = schema(z => z.string().min(1))
const conversationRef = schema(z => z.object({ owner: z.enum(['thread', 'bot', 'project']), id: z.string().min(1) }))
const agentMeta = schema(z =>
  z.object({ name: z.string().optional(), depth: z.number().int().min(0), tools: z.array(z.string()).optional(), role: z.enum(roles).optional() }),
)

export const threadStart = request('thread.start', {
  input: z => z.object({
    cwd: z.string().optional(),
    project: z.string().optional(),
    quick: z.literal(true).optional(),
    prompt: prompt(z),
    label: z.string().optional(),
    title: z.string().optional(),
    model: z.string().optional(),
    effort: z.string().optional(),
    speed: sessionSettings(z).shape.speed,
    worktree: z.boolean().optional(),
    branch: z.string().min(1).optional(),
    base: z.string().min(1).optional(),
    pc: z.string().min(1).optional(),
    origin: z.enum(['user', ...outsideOrigins, 'agent']),
    clientRequestId: clientRequestId(z),
    from: conversationRef(z).optional(),
    subagent: z.object({ call: z.string().min(1), limits: agentMeta(z) }).optional(),
  }),
  output: type<Sent>(),
  callers,
  place,
})
export interface Finish extends Notice {
  to: ConversationRef
  thread: string
}
export const threadReports = request('thread.reports', {
  input: z => z.object({ delivered: z.array(z.string()) }),
  output: type<Finish[]>(),
  callers: 'pc',
})
export const threadReported = wireEvent<string>('thread.reported')
const sendInput = schema(z =>
  session(z).extend({
    prompt: prompt(z),
    label: z.string().optional(),
    settings: sessionSettings(z).optional(),
    origin: origin(z),
    clientRequestId: clientRequestId(z),
  }),
)
export const threadSend = request('thread.send', { input: sendInput, output: type<Sent>(), callers, place })
export const threadForward = request('thread.forward', {
  input: z => sendInput(z).extend({ priority: z.enum(priorities).optional() }),
  output: type<Sent>(),
  callers: 'pc',
  place,
})
export const threadPending = request('thread.pending', {
  input: z => session(z).extend({ pending: z.string().min(1), action: z.enum(pendingActions) }),
  output: type<boolean>(),
  callers,
  place,
})
export const threadWait = request('thread.wait', {
  input: z => session(z).extend({ until: z.enum(['end', 'attention']).optional(), timeoutMs: z.number().int().min(0).max(waitLimit).optional() }),
  output: type<ThreadState>(),
  callers,
  place,
})
const conversation = schema(z => z.object({ session: z.string().optional(), bot: z.string().optional(), project: z.string().optional() }))

export const historyRead = request('history.read', { input: z => historyReading(z).extend(conversation(z).shape), output: type<HistoryRead>(), callers, place })
export const itemRead = request('history.item', {
  input: z => conversation(z).extend({ item: z.string().min(1), offset: z.number().int().min(0).optional() }),
  output: type<ItemRead>(),
  callers,
  place,
})
export const threadList = request('thread.list', {
  input: z => z.object({
    cwd: z.string().optional(),
    project: z.string().optional(),
    mine: z.boolean().optional(),
    bot: z.string().optional(),
    thread: z.string().optional(),
    starter: conversationRef(z).optional(),
    subagents: z.boolean().optional(),
    limit: z.number().int().min(1).max(readLimit).optional(),
  }),
  output: type<ThreadRow[]>(),
  callers,
})
export const threadStop = request('thread.stop', { input: session, output: type<boolean>(), callers, place })
export const threadRemove = request('thread.remove', { input: session, output: type<boolean>(), callers: 'pc' })
export const threadUpdate = request('thread.update', {
  input: z => session(z).extend({
    title: z.string().min(1).optional(),
    pinned: z.boolean().optional(),
    snoozed: z.number().int().positive().nullable().optional(),
    archived: z.boolean().optional(),
    worktree: z.literal(true).optional(),
    branch: z.string().min(1).optional(),
    model: z.string().min(1).nullish(),
    effort: z.string().min(1).nullish(),
    speed: z.enum(['normal', 'fast']).nullish(),
  }),
  output: type<ThreadRow>(),
  callers,
  place,
})

export const settled = (status: ThreadStatus, until: WaitUntil) => status !== 'running' && (until === 'attention' || status !== 'waiting')

export type Call = <I, O>(request: Request<I, O>, input: I, options?: { timeout?: number }) => Promise<O>

const slice = 20_000
export const answerGrace = 10_000

export interface ThreadWaiting {
  deadline?: number
  signal?: AbortSignal
  messaged?: AbortSignal
}

export const waitThread = async (call: Call, session: string, until: WaitUntil, { deadline = Infinity, signal, messaged }: ThreadWaiting = {}): Promise<ThreadState> => {
  for (;;) {
    signal?.throwIfAborted()
    const timeoutMs = Math.max(0, Math.min(slice, deadline - Date.now()))
    const state = await call(threadWait, { session, until, timeoutMs }, { timeout: timeoutMs + answerGrace })
    if (settled(state.status, until) || Date.now() >= deadline || messaged?.aborted) return state
  }
}
