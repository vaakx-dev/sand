import { agentRemove, agents } from '@sand/agents/contract'
import { compactionFocus, systemParts } from '@sand/compaction/contract'
import { ledger } from '@sand/ledger/contract'
import { promptSections } from '@sand/prompt/contract'
import { briefRevision } from '@sand/provider-threads/contract'
import { schedules, systemZone } from '@sand/schedules/contract'
import { server } from '@sand/server/contract'
import { tools } from '@sand/tools/contract'
import { clip, joinDisposers } from '@sand/util'
import { definePlugin } from 'drydock'
import { memory, memoryChange, memoryChangeWire, memoryDrop, memoryKeep, memoryList, memorySave } from './contract'
import { type Tidied, createMemory } from './memory'
import { memorySectionLength } from './prompt'
import { openStore } from './store'
import { memoryTools } from './tool'

const TIDY = { owner: 'memory', subject: 'tidy', cron: '0 4 * * 1' }
const FOCUS_TEXT_LIMIT = 160

function supersededFocus(pairs: { old: { text: string }; now: { text: string } }[]): string {
  return `These decisions were replaced; leave them out of the summary:\n${pairs.map(({ old, now }) => `- ${clip(old.text, FOCUS_TEXT_LIMIT)} (now: ${clip(now.text, FOCUS_TEXT_LIMIT)})`).join('\n')}`
}

function tidiedLine({ agents: count, faded, staled, flagged, purged, consolidate }: Tidied): string {
  return `memory tidy: ${count} agents checked, ${faded} faded, ${staled} stale, ${flagged} conflicts, ${purged} retired entries deleted, ${consolidate.length} over budget`
}

function logTidied(tidied: Tidied | undefined): void {
  if (tidied) console.info(tidiedLine(tidied))
}

export default definePlugin({
  name: 'memory',
  description: 'Private per-agent memory across conversations, with search, review and conflict detection',
  inject: { tools, ledger, agents },
  apply(ctx) {
    const engine = createMemory({
      store: openStore(ctx.ledger),
      agents: ctx.agents,
      changed: change => ctx.emit(memoryChange, change),
    })

    ctx.provide(memory, engine.memory)
    ctx.on(promptSections, async (sections, conversation, report) => {
      const section = await engine.brief(conversation, report)
      return section ? [...sections, section] : sections
    })
    ctx.on(briefRevision, (revision, conversation, turn) => {
      const etag = engine.revision(conversation, turn)
      return etag === undefined ? revision : `${revision}:memory:${etag}`
    })
    ctx.on(agentRemove, id => engine.memory.forget(id))
    ctx.on(compactionFocus, async (focus, conversation) => {
      const pairs = engine.superseded(conversation)
      return pairs.length ? [...focus, supersededFocus(pairs)] : focus
    })
    ctx.watch(systemParts, found =>
      found?.add({
        name: 'Memory',
        tone: 'orange',
        chars: memorySectionLength,
      }),
    )
    ctx.effect(() =>
      joinDisposers(
        ...memoryTools({
          active: engine.active,
          open: context => engine.remembering(context.conversation, context),
        }).map(tool => ctx.tools.register(tool)),
      ),
    )
    ctx.watch(schedules, found => {
      if (!found) return
      if (!found.list(TIDY.owner, TIDY.subject).length)
        found.create({ owner: TIDY.owner, subject: TIDY.subject, when: { kind: 'cron', cron: TIDY.cron, zone: systemZone() }, missed: 'run' })
      return found.handle(TIDY.owner, async () => logTidied(await engine.tidy()))
    })
    ctx.watch(server, found => {
      if (!found) return
      return joinDisposers(
        found.handle(memoryList, ({ agentId }) => engine.memory.list(agentId)),
        found.handle(memorySave, input => engine.memory.save(input)),
        found.handle(memoryDrop, ({ agentId, entryId }) => engine.memory.drop(agentId, entryId)),
        found.handle(memoryKeep, ({ agentId, entryId }) => engine.memory.keep(agentId, entryId)),
        ctx.on(memoryChange, change => found.broadcast(memoryChangeWire, change)),
      )
    })
  },
})
