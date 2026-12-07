import { agents } from '@sand/agents/contract'
import { signedPrompt, type Prompt } from '@sand/chats/contract'
import type { OrchestratorContext } from './context'
import { failure, type Notice } from './contract'

function createOwners(ctx: OrchestratorContext) {
  const roleOf = (id: string) => ctx.get(agents)?.get(id)?.role ?? 'thread'

  const label = (id: string) => ctx.get(agents)?.get(id)?.name || ctx.sessions.open(id)?.title

  return {
    async deliver(to: string, { text, clientRequestId, asks }: Notice) {
      const session = ctx.sessions.open(to)
      if (session) await ctx.turns.send(session, { prompt: text, origin: asks ? 'agent' : 'job', clientRequestId })
      return Boolean(session)
    },
    async record(to: string, text: string) {
      const session = ctx.sessions.open(to)
      if (!session) return
      const turn = ctx.turns.current(session)
      if (turn) await ctx.turns.wait(turn.id, 'end')
      session.append('message', { role: 'user', content: [{ type: 'text', text }] })
    },
    sign(prompt: Prompt, from: string | undefined): Prompt {
      if (!from) return prompt
      const kind = roleOf(from)
      return signedPrompt(prompt, { kind, id: from, label: label(from) || kind })
    },
    chat(id: string) {
      const session = ctx.sessions.open(id)
      if (!session) throw failure('not_found', `No conversation ${id}`)
      return session
    },
    label,
  }
}

type Owners = ReturnType<typeof createOwners>

export { createOwners, type Owners }
