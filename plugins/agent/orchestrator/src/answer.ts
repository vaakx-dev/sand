import type { ConversationRef } from '@sand/engine/contract'
import { untilAborted } from '@sand/util'
import type { OrchestratorContext } from './context'
import { type ThreadState, waitThread as waitAway } from './contract'
import { findThread } from './find'
import { heardBy } from './heard'
import type { Pcs } from './pcs'
import { waitThread } from './state'
import type { Waits } from './waits'

export const createAnswer =
  (ctx: OrchestratorContext, waits: Waits, pcs: Pcs, answered: Set<string>) =>
  (thread: string, by: ConversationRef, signal: AbortSignal) =>
    waits.during(by, thread, async (): Promise<ThreadState> => {
      const heard = heardBy(ctx, by, item => !item.held)
      const until = AbortSignal.any([signal, heard.signal])
      try {
        const pc = await pcs.ownerOf(thread)
        if (!pc) return await waitThread(ctx, findThread(ctx, thread), 'end', until)
        const away = waitAway((request, input, options) => pcs.call(pc, request, input, options?.timeout), thread, 'end', { signal: until })
        away.catch(() => {})
        const state = await untilAborted(away, until).catch((error): ThreadState => {
          if (until.aborted) return { thread, status: 'running' }
          throw error
        })
        if (state.turn && !until.aborted) answered.add(`${thread}@${state.turn}`)
        return state
      } finally {
        void heard.stop()
      }
    })
