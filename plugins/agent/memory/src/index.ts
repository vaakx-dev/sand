import { sessionRemove, sessions } from '@sand/chats/contract'
import { compactionFocus, systemParts } from '@sand/compaction/contract'
import type { Conversation } from '@sand/engine/contract'
import { ledger } from '@sand/ledger/contract'
import { promptSections } from '@sand/prompt/contract'
import { stepPrepare } from '@sand/provider-threads/contract'
import { schedules, systemZone } from '@sand/schedules/contract'
import { server } from '@sand/server/contract'
import { tools } from '@sand/tools/contract'
import { clip, joinDisposers } from '@sand/util'
import { definePlugin } from 'drydock'
import { memory, memoryAct, memoryChange, memoryChangeWire, memoryHealth, memoryList, memoryPut, memoryRead, memoryWrite, type Tidied } from './contract'
import { createMemory } from './memory'
import { memorySectionLength } from './prompt'
import { openStore } from './store'
import { memoryTool } from './tool'

const TIDY = { owner: 'memory', subject: 'tidy', cron: '0 4 * * 1' }
const FOCUS_TEXT_LIMIT = 160

const supersededFocus = (pairs: { old: { text: string }; now: { text: string } }[]) =>
  `These decisions were replaced; leave them out of the summary:\n${pairs.map(({ old, now }) => `- ${clip(old.text, FOCUS_TEXT_LIMIT)} (now: ${clip(now.text, FOCUS_TEXT_LIMIT)})`).join('\n')}`

const tidiedLine = ({ refs, faded, staled, flagged, purged, consolidate }: Tidied) =>
  `memory tidy: ${refs} memories checked, ${faded} faded, ${staled} stale, ${flagged} conflicts, ${purged} retired entries deleted, ${consolidate.length} over budget`

const logTidied = (tidied: Tidied | undefined) => {
  if (tidied) console.info(tidiedLine(tidied))
}

export default definePlugin({
  name: 'memory',
  description:
    'Memory that lasts across conversations, kept as typed entries (rules, decisions, pointers, observations) in sand.db: they load into each conversation within a fixed budget, stale or unconfirmed ones fade, contradictions are caught on write, and a weekly tidy keeps it current. Other plugins say whose memory a conversation uses and which memories it may read; the user can add, edit, confirm and undo entries',
  inject: { tools, sessions, ledger },
  apply(ctx) {
    const engine = createMemory({ store: openStore(ctx.ledger), changed: (ref, change) => ctx.emit(memoryChange, ref, change) })
    const subagent = (conversation: Conversation) => ctx.sessions.open(conversation.id)?.kind === 'agent'
    const writer = (conversation: Conversation) => (subagent(conversation) ? undefined : engine.memory.of(conversation))

    ctx.provide(memory, engine.memory)
    ctx.on(promptSections, async (sections, conversation) => {
      const section = await engine.brief(conversation)
      return section ? [...sections, section] : sections
    })
    ctx.on(stepPrepare, async (_request, conversation) => engine.changedElsewhere(conversation) || undefined)
    ctx.on(sessionRemove, engine.forgetBrief)
    ctx.on(compactionFocus, async (focus, conversation) => {
      const pairs = engine.superseded(conversation)
      return pairs.length ? [...focus, supersededFocus(pairs)] : focus
    })
    ctx.watch(systemParts, found =>
      found?.add({
        name: 'Memory',
        tone: 'orange',
        chars: system => engine.spaces().reduce((sum, space) => sum + memorySectionLength(system, space), 0),
      }),
    )
    ctx.effect(() =>
      ctx.tools.register(
        memoryTool({
          active: conversation => writer(conversation) !== undefined,
          open(context) {
            const ref = writer(context.conversation)
            if (!ref) throw new Error('This conversation has no memory it can write')
            return engine.remembering(context.conversation, ref, context)
          },
        }),
      ),
    )
    ctx.watch(schedules, found => {
      if (!found) return
      if (!found.list(TIDY.owner, TIDY.subject).length)
        found.create({ owner: TIDY.owner, subject: TIDY.subject, when: { kind: 'cron', cron: TIDY.cron, zone: systemZone() }, missed: 'run' })
      return found.handle(TIDY.owner, async () => logTidied(await engine.memory.tidy()))
    })
    ctx.watch(server, found => {
      if (!found) return
      return joinDisposers(
        found.handle(memoryRead, ref => engine.memory.read(ref)),
        found.handle(memoryWrite, ({ text, etag, ...ref }) => engine.memory.write(ref, { text, etag })),
        found.handle(memoryList, ref => engine.memory.list(ref)),
        found.handle(memoryAct, ({ entry, action, ...ref }) => engine.memory.act(ref, entry, action)),
        found.handle(memoryPut, ({ ref, ...entry }) => engine.memory.put(ref, entry)),
        found.handle(memoryHealth, ({ refs }) => engine.memory.health(refs)),
        ctx.on(memoryChange, ref =>
          void engine.doc(ref).then(
            doc => found.broadcast(memoryChangeWire, [ref, doc]),
            error => ctx.report(error),
          ),
        ),
      )
    })
  },
})
