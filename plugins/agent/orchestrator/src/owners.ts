import { type ContextRecord, contextLink, type Prompt, type UserContent } from '@sand/chats/contract'
import type { ConversationRef, Owner } from '@sand/engine/contract'
import { uuid } from '@sand/util'
import type { OrchestratorContext } from './context'
import { failure, type Notice, type OwnerKind } from './contract'

const signed = (prompt: Prompt, record: ContextRecord): UserContent[] => {
  const link = contextLink(record)
  const content: UserContent[] = typeof prompt === 'string' ? [{ type: 'text', text: `${link} ${prompt}` }] : [{ type: 'text', text: link }, ...prompt]
  return [...content, { type: 'context', records: [record] }]
}

export const createOwners = (ctx: OrchestratorContext) => {
  const kinds = new Map<Owner, OwnerKind>()

  const register = (owner: Owner, kind: OwnerKind) => {
    kinds.set(owner, kind)
    return () => void (kinds.get(owner) === kind && kinds.delete(owner))
  }

  const chatOf = ({ owner, id }: ConversationRef) => {
    const session = ctx.sessions.open(id)
    return session?.owner === owner ? session : undefined
  }

  ctx.effect(() => register('thread', { label: id => ctx.sessions.open(id)?.title }))

  return {
    register,
    async deliver(to: ConversationRef, { text, clientRequestId, asks }: Notice) {
      const session = chatOf(to)
      if (session) await ctx.turns.send(session, { prompt: text, origin: asks ? 'agent' : 'job', clientRequestId })
      return Boolean(session)
    },
    async record(to: ConversationRef, text: string) {
      const session = chatOf(to)
      if (!session) return
      const turn = ctx.turns.current(session)
      if (turn) await ctx.turns.wait(turn.id, 'end')
      session.append('message', { role: 'user', content: [{ type: 'text', text }] })
    },
    sign(prompt: Prompt, from: ConversationRef | undefined): Prompt {
      if (!from) return prompt
      const kind = kinds.get(from.owner)
      if (!kind) throw failure('invalid_request', `Nothing speaks for ${from.owner} conversations`)
      return signed(prompt, { v: 1, id: uuid(), kind: from.owner, label: kind.label(from.id) || from.owner, data: { id: from.id, sent: true } })
    },
    chat(conversation: ConversationRef) {
      const session = chatOf(conversation)
      if (!session) throw failure('not_found', `No ${conversation.owner} ${conversation.id}`)
      return session
    },
    label: ({ owner, id }: ConversationRef) => kinds.get(owner)?.label(id),
    home: (from: ConversationRef | undefined) => from && kinds.get(from.owner)?.project?.(from.id),
  }
}

export type Owners = ReturnType<typeof createOwners>
