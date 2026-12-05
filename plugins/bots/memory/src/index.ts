import { ask } from '@sand/ask/contract'
import { botRemove, bots } from '@sand/bots/contract'
import { promptSections } from '@sand/prompt/contract'
import { stepPrepare } from '@sand/provider-threads/contract'
import { schedules, systemZone } from '@sand/schedules/contract'
import { server } from '@sand/server/contract'
import { tools } from '@sand/tools/contract'
import { joinDisposers } from '@sand/util'
import { definePlugin } from 'drydock'
import { botMemory, botMemoryChangeWire, botMemoryDream, botMemoryRead, botMemoryWrite } from './contract'
import { createDistiller } from './dream'
import { createBrief } from './prompt'
import { createBotMemoryStore } from './store'
import { registerBotMemoryTools } from './tools'

const DREAM_SCHEDULE = { owner: 'bot-memory-dream', subject: 'nightly', cron: '0 3 * * *' }

export default definePlugin({
  name: 'bot-memory',
  description: "Each bot's own curated MEMORY.md, daily append-only episodic logs, scoped tools, prompt injection, and nightly dreaming consolidation",
  inject: { bots, tools },
  apply(ctx) {
    let broadcast: ((bot: string) => void) | undefined

    const store = createBotMemoryStore({
      bots: ctx.bots,
      distill: createDistiller(() => ctx.get(ask)),
      onChange: bot => broadcast?.(bot),
      onError: error => ctx.report(error),
    })

    const brief = createBrief(store)

    ctx.provide(botMemory, store)

    ctx.on(promptSections, async (sections, conversation) => {
      const section = await brief.section(conversation)
      return section ? [...sections, section] : sections
    })

    ctx.on(stepPrepare, async (_request, conversation) => (await brief.stale(conversation)) || undefined)

    ctx.on(botRemove, brief.forget)

    ctx.effect(() => registerBotMemoryTools(ctx.tools, store))

    ctx.watch(schedules, found => {
      if (!found) return
      if (!found.list(DREAM_SCHEDULE.owner, DREAM_SCHEDULE.subject).length) {
        found.create({
          owner: DREAM_SCHEDULE.owner,
          subject: DREAM_SCHEDULE.subject,
          when: { kind: 'cron', cron: DREAM_SCHEDULE.cron, zone: systemZone() },
          missed: 'run',
        })
      }
      return found.handle(DREAM_SCHEDULE.owner, async (_schedule, _fire, signal) => {
        await store.dreamAll(signal)
      })
    })

    ctx.watch(server, found => {
      if (!found) {
        broadcast = undefined
        return
      }
      broadcast = bot => found.broadcast(botMemoryChangeWire, { bot })
      return joinDisposers(
        () => {
          broadcast = undefined
        },
        found.handle(botMemoryRead, ({ bot }) => store.read(bot)),
        found.handle(botMemoryWrite, ({ bot, content, etag }) => store.write(bot, content, etag)),
        found.handle(botMemoryDream, ({ bot }) => store.dream(bot)),
      )
    })
  },
})
