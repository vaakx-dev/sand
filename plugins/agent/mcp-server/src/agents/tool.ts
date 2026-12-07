import type { Conversation, ConversationRole } from '@sand/engine/contract'
import type { Server } from '@sand/server/contract'
import type { Tool } from '@sand/tools/contract'
import type { ZodObject } from 'zod'
import { type McpTool, resultText } from '../contract'

const callerOf = ({ id }: Conversation) => ({ device: 'sand', kind: 'agent', actor: { id } }) as const

export const agentTool = <S extends ZodObject>(
  server: Server,
  { name, description, group, always, input, secret, access, act, agents, run }: McpTool<S>,
  roleOf: (conversation: Conversation) => ConversationRole = conversation => conversation.role ?? 'thread',
): Tool<S> => ({
  name,
  description,
  ...(secret && { secret }),
  ...(group && { group }),
  ...(always && { always }),
  input,
  act: act ?? (() => ({ effect: access === 'read' ? 'read' : 'run' })),
  parallel: access === 'read',
  timeoutMs: Infinity,
  ...(agents && { active: conversation => agents.includes(roleOf(conversation)) }),
  async run(given, { conversation, cwd, signal, messaged }) {
    const caller = callerOf(conversation)
    const answer = await run(given, {
      call: (request, body) => server.ask(request, body, caller),
      actor: caller.actor,
      signal,
      messaged,
      here: cwd,
    })
    return resultText(answer)
  },
})
