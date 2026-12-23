import { type Message, type Session, textOf } from '@sand/chats/contract'
import type { TurnInfo } from './contract'

function finalReply(session: Session, turn: TurnInfo): string {
  const last = session.path(turn.id, turn.prompt).findLast(entry => entry.type === 'message')
  const message = last?.data as Message | undefined
  return message?.role === 'assistant' ? textOf(message.content).trim() : ''
}

export { finalReply }
