import { agents, isTopLevel } from '@sand/agents/contract'
import { sessions } from '@sand/chats/contract'
import { engine } from '@sand/engine/contract'
import { hostChannel } from '@sand/host-runtimes/contract'
import { orchestrator } from '@sand/orchestrator/contract'
import { turnEnd, turns } from '@sand/turns-contract/contract'
import { definePlugin } from 'drydock'
import { notify, notifyRoute } from '../contract'
import { createAttention } from './attention'
import { turnMoment } from './turns'

export default definePlugin({
  name: 'devices-notify',
  description: "Routes this runtime's moments, such as a finished turn or a failed one, to the host for top-level agents",
  inject: { hostChannel },
  apply(ctx) {
    const report = (error: unknown) => ctx.report(error)
    const attention = createAttention({
      host: ctx.hostChannel,
      agents: () => ctx.get(agents),
      engine: () => ctx.get(engine),
      orchestrator: () => ctx.get(orchestrator),
      sessions: () => ctx.get(sessions),
      turns: () => ctx.get(turns),
    })

    ctx.on(turnEnd, (session, result) => {
      const moment = turnMoment(session, result)
      if (!moment) return
      const resolved = ctx.get(engine)?.agentOf(session)
      const role = resolved?.role ?? ctx.get(agents)?.get(session.id)?.role ?? 'thread'
      if (!isTopLevel(role)) return
      attention.routeAgent({ agentId: session.id, role }, moment).catch(report)
    })

    ctx.effect(() =>
      ctx.hostChannel.on(notifyRoute, ({ agentId, role, moment }) => {
        attention.routeAttention({ agentId, role }, moment).catch(report)
      }),
    )

    ctx.provide(notify, attention)
  },
})
