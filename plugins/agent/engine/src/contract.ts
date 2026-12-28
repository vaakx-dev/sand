import type { ContextReport, Delivery, LLMRequest, NativeRef, Selection, SettingsPatch, ToolSpec, Usage } from '@sand/accounts/contract'
import { promptOrigins as turnOrigins, type PromptOrigin as TurnOrigin } from '@sand/chats/contract'
import type {
  AppendMeta,
  Entry,
  Message,
  Prompt,
  Session,
  StopReason,
  ToolCallBlock,
  ToolResultBlock,
  ToolResultContent,
  UserContent,
  WireSession,
  WireSessionRef,
} from '@sand/chats/contract'
import { helloField, wireEvent } from '@sand/host-hub/contract'
import { ContractError } from '@sand/util'
import { type Dispose, event, service } from 'drydock'

type ConversationRole = 'thread' | 'bot' | 'sub'

interface AgentContext {
  role: ConversationRole
  parent?: string
  depth?: number
  ancestors?: string[]
}

type AgentResolver = (conversation: Conversation) => AgentContext | undefined

interface Conversation {
  id: string
  cwd: string
  role?: ConversationRole
  parent?: string | null
  append(type: string, data: unknown, meta?: AppendMeta): Entry
  readonly head?: string | null
  entry?(id: string): Entry | undefined
  path(): Entry[]
  pathSince?: Session['pathSince']
  first?: Session['first']
  latest?: Session['latest']
  entries(): Entry[]
}

class Interruption extends ContractError {
  static override readonly brand = Symbol.for('sand.error.Interruption')

  constructor(
    reason: string,
    readonly note: string,
  ) {
    super(reason)
  }
}

type TurnStatus = 'running' | 'waiting' | 'completed' | 'interrupted' | 'failed' | 'lost'

interface WaitReason {
  kind: 'secret' | 'question' | 'permission'
  call: string
  title: string
}

interface TurnResult {
  stopReason: StopReason | 'interrupted' | 'error' | 'limited' | 'moved' | 'reloaded'
  usage: Usage
  text: string
  steps: number
  error?: string
  detail?: string
  resetsAt?: number
}

interface TurnEnding {
  stopReason: TurnResult['stopReason'] | 'lost'
  error?: string
  resetsAt?: number
}

interface SystemPrompt {
  revision: string
  render(model: string): Promise<string>
}

interface TurnInfo {
  id: string
  session: string
  role?: ConversationRole
  parent?: string
  ordinal: number
  status: TurnStatus
  origin: TurnOrigin
  selection: Selection
  providerThread?: string
  prompt: string
  step: number
  usage: Usage
  waiting?: WaitReason
  stopReason?: TurnEnding['stopReason']
  error?: string
  detail?: string
  started: number
  ended?: number
  pending?: string
}

const priorities = ['user', 'lead', 'ask', 'watch', 'routine'] as const

type Priority = (typeof priorities)[number]

interface SendInput {
  prompt: Prompt
  label?: string
  origin?: TurnOrigin
  priority?: Priority
  fresh?: boolean
  clientRequestId: string
  settings?: SettingsPatch
}

type SendResult = { disposition: 'started'; turn: string } | { disposition: 'steered' | 'queued'; pending: string; turn?: string }

type PendingKind = 'steer' | 'queue'

interface PendingItem {
  clientRequestId?: string
  id: string
  kind: PendingKind
  label: string
  prompt: Prompt
  origin: TurnOrigin
  priority: Priority
  fresh: boolean
  held: boolean
  at: number
}

const SENDER_ORIGINS = new Set<TurnOrigin>(['user', 'cli', 'mcp', 'agent', 'bot'])

const stopsWaits = ({ kind, origin }: PendingItem) => kind === 'steer' && SENDER_ORIGINS.has(origin)

type WaitUntil = 'end' | 'attention'

const freshEntry = 'fresh-context'

interface RunOptions {
  origin?: TurnOrigin
  signal?: AbortSignal
}

interface StepDone {
  native?: NativeRef
  delivered?: Delivery
  usage: Usage
  cacheTtlMs?: number
  context?: ContextReport
  sentAt: number
  reply: string
}

interface Step {
  request: LLMRequest & { model: string }
  thread?: string
  settle(done: StepDone): void
  lost(error: unknown): boolean
}

interface Turns {
  send(session: Session, input: SendInput, signal?: AbortSignal): Promise<SendResult>
  run(session: Session, prompt: Prompt, options?: RunOptions): Promise<TurnResult>
  interrupt(session: Session, turn?: string): boolean
  stop(session: string, interruption: Interruption): boolean
  open(id: string): Session | undefined
  current(session: Session): TurnInfo | undefined
  get(turn: string): TurnInfo | undefined
  list(session: Session, before?: number, limit?: number): TurnInfo[]
  live(): TurnInfo[]
  wait(turn: string, until: WaitUntil, signal?: AbortSignal): Promise<TurnInfo>
  follow(session: Session, sent: SendResult, signal?: AbortSignal): Promise<TurnInfo | undefined>
  reply(session: Session, turn: string): string | undefined
  pending(session: Session): PendingItem[]
  withdraw(session: Session, pending: string): boolean
  hold(session: Session, pending: string, held: boolean): boolean
  resolveAgent(resolver: AgentResolver): Dispose
  agentOf(conversation: Conversation): AgentContext
}

const turns = service<Turns>('turns')

interface ViewReset {
  keep: string | null
  pinned?: string
  thread?: string
}

interface EntryView {
  type: string
  message(entry: Entry, path: Entry[]): Message | undefined
  resets?(entry: Entry): ViewReset
}

interface EntryViews {
  resetTypes(): string[]
  register(view: EntryView): Dispose
  get(type: string): EntryView | undefined
}

const entryViews = service<EntryViews>('entryViews')

type HoldStep = 'send' | 'dispatch'

const turnStart = event<(session: Session, prompt: Message, info: TurnInfo) => void>('turn.start')
const turnReady = event<(start: Entry, session: Session, signal: AbortSignal) => Promise<void> | void>('turn.ready')
const turnEnd = event<(session: Session, result: TurnResult, info: TurnInfo) => void>('turn.end')
const turnLost = event<(session: Session, info: TurnInfo) => void>('turn.lost')
const turnChange = event<(info: TurnInfo, source?: 'external') => void>('turn.change')
const turnPending = event<(session: Session) => void>('turn.pending')
const turnPrompt = event<(content: UserContent[], session: Session) => UserContent[] | Promise<UserContent[]>>('turn.prompt')
const stepTools = event<(tools: ToolSpec[], session: Session) => ToolSpec[] | Promise<ToolSpec[]>>('step.tools')
const toolStart = event<(call: ToolCallBlock, session: Session, started: number) => void>('tool.start')
const toolProgress = event<(call: ToolCallBlock, text: string, session: Session) => void>('tool.progress')
const toolResult = event<(result: ToolResultBlock, call: ToolCallBlock, session: Session) => ToolResultBlock>('tool.result')
const toolContent = event<(content: ToolResultContent[], conversation: Conversation) => ToolResultContent[] | Promise<ToolResultContent[]>>('tool.content')
const turnHold = event<(conversation: Conversation, origin: TurnOrigin, step: HoldStep) => true | undefined>('conversation.turn.hold')
const conversationStop = event<(conversation: Conversation, interruption?: Interruption) => void>('conversation.stop')

const turnStartWire = wireEvent<[session: WireSession, prompt: Message]>('turn.start')
const turnEndWire = wireEvent<[session: WireSession, result: TurnResult]>('turn.end')
const turnChangeWire = wireEvent<[session: WireSessionRef, info: TurnInfo]>('turn.change')
const turnPendingWire = wireEvent<[session: string, pending: PendingItem[]]>('turn.pending')
const toolStartWire = wireEvent<[call: ToolCallBlock, session: WireSessionRef, started: number]>('tool.start')
const toolProgressWire = wireEvent<[call: ToolCallBlock, text: string, session: WireSessionRef]>('tool.progress')
const toolResultWire = wireEvent<[result: ToolResultBlock, call: ToolCallBlock, session: WireSessionRef]>('tool.result')

const helloTurns = helloField<Record<string, TurnInfo>>('turns')

export {
  conversationStop,
  entryViews,
  freshEntry,
  helloTurns,
  Interruption,
  priorities,
  stepTools,
  stopsWaits,
  toolContent,
  toolProgress,
  toolProgressWire,
  toolResult,
  toolResultWire,
  toolStart,
  toolStartWire,
  turnChange,
  turnChangeWire,
  turnEnd,
  turnEndWire,
  turnHold,
  turnLost,
  turnOrigins,
  turnPending,
  turnPendingWire,
  turnPrompt,
  turnReady,
  turns,
  turnStart,
  turnStartWire,
}
export type {
  AgentContext,
  AgentResolver,
  Conversation,
  ConversationRole,
  EntryView,
  EntryViews,
  HoldStep,
  PendingItem,
  PendingKind,
  Priority,
  RunOptions,
  SendInput,
  SendResult,
  Step,
  StepDone,
  SystemPrompt,
  TurnEnding,
  TurnInfo,
  TurnOrigin,
  TurnResult,
  Turns,
  TurnStatus,
  ViewReset,
  WaitReason,
  WaitUntil,
}
