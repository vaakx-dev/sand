import type { Usage } from '@sand/accounts/contract'
import type { Message, StopReason, ToolCallBlock, ToolResultBlock } from '@sand/chats/contract'
import type { Conversation, TurnInfo, TurnResult } from '../contract'
import type { PartialReply } from './partial'

export interface TurnRun<C extends Conversation> {
  info: TurnInfo
  conversation: C
  signal: AbortSignal
  partial: PartialReply
  usage: Usage
  reply: string
  steps: number
}

export interface StepDone {
  message: Message
  stopReason: StopReason
}

export interface TurnHooks {
  step(): Promise<StepDone>
  tools(calls: ToolCallBlock[]): Promise<void>
  answer(results: ToolResultBlock[]): void
  steer(): Promise<boolean>
  nudge(): boolean
}

export interface Resumption {
  calls: ToolCallBlock[]
  replied: boolean
}

export interface Turn {
  signal: AbortSignal
  hooks: TurnHooks
  maxSteps: number
  steps(): number
  leaving(): boolean
}

export type TurnOutcome = Pick<TurnResult, 'stopReason'> & { handed?: true; cause?: string }
