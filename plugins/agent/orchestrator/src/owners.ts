import { agents } from '@sand/agents/contract'
import { signedPrompt, type Prompt } from '@sand/chats/contract'
import type { ConversationRef } from '@sand/engine/contract'
import type { OrchestratorContext } from './context'
import { failure, type Notice } from './contract'

function createOwners(ctx: OrchestratorContext) {
  const chatOf = ({ owner, id }: ConversationRef) => {
    const session = ctx.sessions.open(id)
    return session?.owner === owner ? session : undefined
  }

  const label = ({ id }: ConversationRef) => ctx.get(agents)?.get(id)?.name || ctx.sessions.open(id)?.title

  return {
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
      return signedPrompt(prompt, { kind: from.owner, id: from.id, label: label(from) || from.owner })
    },
    chat(conversation: ConversationRef) {
      const session = chatOf(conversation)
      if (!session) throw failure('not_found', `No ${conversation.owner} ${conversation.id}`)
      return session
    },
    label,
  }
}

type Owners = ReturnType<typeof createOwners>

export { createOwners, type Owners }
