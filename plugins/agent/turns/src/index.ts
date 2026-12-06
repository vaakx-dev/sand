import { type Session, sessionArchive, sessionBusy, sessionRemove } from '@sand/chats/contract'
import type { TurnInfo as EngineTurn, Runner } from '@sand/engine/contract'
import { needs } from '@sand/tools/contract'
import { turns, type Turns } from '@sand/turns-contract/contract'
import { definePlugin } from 'drydock'
import { sessionBrief } from './brief'
import { inject, type TurnsContext } from './context'
import { sessionConversations, turnOf } from './conversations'
import { finalReply } from './reply'
import { serveTurns } from './serve'

const found = (info: EngineTurn | undefined) => info && turnOf(info)

const attach = (ctx: TurnsContext): Runner<Session> => {
  ctx.effect(() => ctx.providerThreads.brief('thread', sessionBrief(ctx)))
  ctx.effect(() => ctx.tools.offer('thread', () => needs))
  const runner = ctx.engine.attach(sessionConversations(ctx))
  ctx.effect(() => runner.detach)
  ctx.on(sessionRemove, id => {
    runner.forget(id)
    ctx.providerThreads.forget({ owner: 'thread', id })
  })
  return runner
}

export default definePlugin({
  name: 'turns',
  description: 'Runs the turns of each chat on the engine and serves them to pages',
  inject,
  apply(ctx) {
    const runner = attach(ctx)

    const service: Turns = {
      send(session, { settings, ...input }) {
        if (settings) ctx.modelSettings.change(session, settings)
        return runner.send(session, input)
      },
      run: (session, prompt, options) => runner.run(session, prompt, options),
      interrupt: (session, turn) => runner.interrupt(session, turn),
      current: session => found(runner.current(session)),
      get: turn => found(runner.get(turn)),
      list: (session, before, limit) => runner.list(session, before, limit).map(turnOf),
      wait: async (turn, until, signal) => turnOf(await runner.wait(turn, until, signal)),
      follow: async (session, sent, signal) => found(await runner.follow(session, sent, signal)),
      reply: (session, turn) => (runner.get(turn)?.ended === undefined ? undefined : finalReply(session, turn)),
      pending: session => runner.pending(session),
      withdraw: (session, pending) => runner.withdraw(session, pending),
      hold: (session, pending, held) => runner.hold(session, pending, held),
    }

    ctx.provide(turns, service)
    serveTurns(ctx, service, () => runner.live().map(turnOf))
    ctx.on(sessionBusy, session => service.current(session) !== undefined)
    ctx.on(sessionArchive, session => ctx.providerThreads.release(session))
  },
})
