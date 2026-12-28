import type { Effort, LLMRequest, NativeRef, Speed, ToolSpec } from '@sand/accounts/contract'
import type { ChatKind, Message } from '@sand/chats/contract'
import type { Conversation, Step, StepDone, SystemPrompt, TurnInfo } from '@sand/engine/contract'
import { event, service, type Dispose } from 'drydock'

export type Segment = { entries: [from: string, to: string] } | { summary: string } | { handoff: string; to: string }

export type ThreadStatus = 'idle' | 'active' | 'uncertain' | 'retired'

export interface ProviderThreadInfo {
  id: string
  conversation: string
  source: string
  model: string
  generation: number
  native?: NativeRef
  status: ThreadStatus
  system: string
  revision?: string
  seen: Segment[]
  effort?: Effort
  speed: Speed
  context: number
  window?: number
  used: number
  created: number
}

export type HandoffStrategy = 'full' | 'delta' | 'transcript'

export type Transition =
  | { type: 'reuse' }
  | { type: 'reconfigure' }
  | { type: 'restart_and_resume' }
  | { type: 'handoff'; strategy: HandoffStrategy }

export interface Brief {
  prompt(conversation: Conversation): Promise<SystemPrompt>
  tools(conversation: Conversation, messages: Message[]): ToolSpec[] | Promise<ToolSpec[]>
  kind?(conversation: Conversation): ChatKind
}

export interface ProviderThreads {
  brief(brief: Brief): Dispose
  step(conversation: Conversation, turn: TurnInfo, signal: AbortSignal): Promise<Step>
  abandon(thread: string): void
  active(conversation: string): ProviderThreadInfo | undefined
  view(conversation: Conversation): Promise<LLMRequest | undefined>
  release(conversation: string): void
  forget(conversation: string): void
}

export const providerThreads = service<ProviderThreads>('providerThreads')

export const briefRevision = event<(revision: string, conversation: Conversation, turn: string) => string>('brief.revision')
export const briefTools = event<(tools: ToolSpec[], conversation: Conversation) => ToolSpec[] | Promise<ToolSpec[]>>('brief.tools')

export const stepPrepare = event<(request: LLMRequest, conversation: Conversation, turn: TurnInfo, signal: AbortSignal) => Promise<boolean | undefined>>(
  'step.prepare',
)
export const stepSettle = event<(request: LLMRequest, conversation: Conversation, turn: TurnInfo, done: StepDone) => void>('step.settle')
export const contextOverflow = event<(conversation: Conversation, turn: TurnInfo, error: unknown, signal: AbortSignal) => boolean | undefined>(
  'context.overflow',
)
