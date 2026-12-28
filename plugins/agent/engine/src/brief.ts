import { sessions } from '@sand/chats/contract'
import type { Brief } from '@sand/provider-threads/contract'
import type { EngineContext } from './context'
import { stepTools } from './contract'

function sessionBrief(ctx: EngineContext): Brief {
  const session = (id: string) => ctx.get(sessions)!.require(id)
  return {
    prompt: conversation => ctx.context.prepare(session(conversation.id)),
    tools(conversation, messages) {
      const found = session(conversation.id)
      return ctx.waterfall(stepTools, ctx.context.tools(found, messages), found)
    },
    kind: conversation => session(conversation.id).kind,
  }
}

export { sessionBrief }
