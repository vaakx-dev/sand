import { type Conversation, type HoldStep, turnHold, type TurnOrigin } from '../contract'
import type { EngineContext } from '../context'

export const createHolds = (ctx: EngineContext) => {
  const held = new Set<string>()

  return {
    async check(conversation: Conversation, origin: TurnOrigin, step: HoldStep) {
      const holding = Boolean(await ctx.bail(turnHold, conversation, origin, step))
      if (holding) held.add(conversation.id)
      else held.delete(conversation.id)
      return holding
    },
    on: (conversation: Conversation) => held.has(conversation.id),
  }
}

export type Holds = ReturnType<typeof createHolds>
