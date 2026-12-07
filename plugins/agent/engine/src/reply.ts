import { type Message, type Session, textOf } from '@sand/chats/contract'

function finalReply(session: Session, turn: string): string {
  const last = session.path().findLast(entry => entry.turn === turn && entry.type === 'message')
  const message = last?.data as Message | undefined
  return message?.role === 'assistant' ? textOf(message.content).trim() : ''
}

export { finalReply }
