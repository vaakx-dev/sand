import { limitsRefresh, llm, llmLimits } from '@sand/accounts/contract'
import { sessions } from '@sand/chats/contract'
import { server } from '@sand/server/contract'
import { joinDisposers } from '@sand/util'
import { definePlugin } from 'drydock'
import {
  nativeSessions,
  usageChanged,
  usageHistory,
  usageHistorySlim,
  usagePrices,
  usageReader,
  usageSummary,
  usageSummarySlim,
} from './contract'
import { OutsideTurns } from './summary/outside'
import { pricesHandler } from './summary/prices'
import { usageHandlers } from './summary/serve'

export default definePlugin({
  name: 'usage',
  description: 'Token and cost totals and plan limits for the usage page and sand usage, from sand and from apps run outside it',
  inject: { sessions },
  apply(ctx) {
    const refreshLimits = () => {
      const current = ctx.get(llm)
      return current?.refreshLimits?.() ?? current?.limits?.()
    }
    const outside = new OutsideTurns({
      llm: () => ctx.get(llm),
      native: () => ctx.get(nativeSessions),
      changed: () => handlers.warm.schedule(),
    })
    const handlers = usageHandlers({ sessions: ctx.sessions, llm: () => ctx.get(llm), outside }, () => ctx.get(server)?.broadcast(usageChanged, undefined), error => ctx.report(error))
    ctx.watch(llm, () => { handlers.warm.schedule(0) })
    ctx.on(llmLimits, () => handlers.warm.schedule())
    ctx.effect(() => handlers.warm.stop)
    ctx.provide(usageReader, { summary: handlers.readerSummary, forecast: handlers.warm.forecast })
    ctx.watch(server, found =>
      found
        ? joinDisposers(
            found.handle(usageSummary, handlers.summary),
            found.handle(usageSummarySlim, handlers.summarySlim),
            found.handle(usageHistory, handlers.history),
            found.handle(usageHistorySlim, handlers.historySlim),
            found.handle(usagePrices, pricesHandler(() => ctx.get(llm))),
            found.handle(limitsRefresh, refreshLimits),
          )
        : undefined,
    )
  },
})
