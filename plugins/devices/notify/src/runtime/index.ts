import { sessions } from '@sand/chats/contract'
import { hostChannel } from '@sand/host-runtimes/contract'
import { orchestrator } from '@sand/orchestrator/contract'
import { turnEnd, turns } from '@sand/turns-contract/contract'
import { definePlugin } from 'drydock'
import { notify, notifyRoute } from '../contract'
import { createAttention } from './attention'
import { turnMoment } from './turns'

export default definePlugin({
  name: 'devices-notify',
  description:
    "Routes this runtime's moments, such as a finished turn or a failed one: to the host to notify your devices, or, from a Team Lead or its workers, to its Project Lead instead",
  inject: { hostChannel },
  apply(ctx) {
    const report = (error: unknown) => ctx.report(error)
    const attention = createAttention({ host: ctx.hostChannel, orchestrator: () => ctx.get(orchestrator), sessions: () => ctx.get(sessions), turns: () => ctx.get(turns) })

    ctx.on(turnEnd, (session, result) => {
      const moment = turnMoment(session, result)
      if (moment) attention.routeAttention({ owner: session.owner, id: session.id }, moment).catch(report)
    })
    ctx.effect(() => ctx.hostChannel.on(notifyRoute, ({ source, moment }) => void attention.routeAttention(source, moment).catch(report)))
    ctx.provide(notify, attention)
  },
})
