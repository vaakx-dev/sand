import type { Usage } from '@sand/accounts/contract'
import type { Message, Session, StopReason, ToolCallBlock, ToolResultBlock } from '@sand/chats/contract'
import type { TurnInfo, TurnResult } from '../contract'
import type { PartialReply } from './partial'

interface TurnRun {
  info: TurnInfo
  session: Session
  signal: AbortSignal
  partial: PartialReply
  usage: Usage
  reply: string
  steps: number
  callIds: Set<string>
}

interface StepDone {
  message: Message
  stopReason: StopReason
}

interface TurnHooks {
  step(): Promise<StepDone>
  tools(calls: ToolCallBlock[]): Promise<void>
  answer(results: ToolResultBlock[]): void
  steer(): Promise<boolean>
  nudge(): boolean
}

interface Resumption {
  calls: ToolCallBlock[]
  replied: boolean
}

interface Turn {
  signal: AbortSignal
  hooks: TurnHooks
  leaving(): boolean
}

type TurnOutcome = Pick<TurnResult, 'stopReason'> & { handed?: true }

export type { Resumption, StepDone, Turn, TurnHooks, TurnOutcome, TurnRun }
