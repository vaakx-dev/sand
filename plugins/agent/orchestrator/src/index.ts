import { type HistoryReading, readHistory, readItem } from '@sand/chats/contract'
import type { ConversationRef, Owner } from '@sand/engine/contract'
import { definePlugin } from 'drydock'
import { inject } from './context'
import { createAnswer } from './answer'
import { openAssignments } from './assignments'
import { createAsk } from './ask'
import { type Orchestrator, orchestrator, threadForward } from './contract'
import { findThread } from './find'
import { reportFinished } from './finished'
import { createHierarchy } from './hierarchy'
import { createOwners } from './owners'
import { createPcs } from './pcs'
import { openReceipts } from './receipts'
import { schema } from './schema'
import { archiveSubagents } from './archive'
import { createAway } from './away'
import { openOutbox } from './outbox'
import { removeStarted, removeSubagents } from './remove'
import { stopSubagents } from './stop'
import { serveThreads } from './serve'
import { createStart } from './start'
import { openStarters } from './starters'
import { waitThread } from './state'
import { createWaits } from './waits'
import { createLive } from './live'
import { createWorking } from './working'

export default definePlugin({
  name: 'orchestrator',
  description:
    "Threads for the sand thread command, outside agents and sand's own agents: start threads and subagents, message, wait for, read, list and stop them on this PC or your other PCs, built on turns. A subagent tells whoever started it when it finishes and is archived with its parent; a thread stands on its own",
  inject,
  apply(ctx) {
    ctx.ledger.migrate('orchestrator', schema)
    const starters = openStarters(ctx.ledger)
    const assignments = openAssignments(ctx.ledger)
    const waits = createWaits()
    const answered = new Set<string>()
    const owners = createOwners(ctx)
    const hierarchy = createHierarchy(ctx.sessions, starters)
    const pcs = createPcs(ctx)
    const start = createStart(ctx, openReceipts(ctx.ledger), starters, owners, pcs)
    const outbox = openOutbox(ctx.ledger)
    const named = ({ owner, id }: ConversationRef): Partial<Record<Owner, string>> => ({ [owner]: id })
    const working = createWorking(ctx, starters)
    const liveOf = createLive(ctx, working)
    const read = (conversation: ConversationRef, reading: HistoryReading, reader?: ConversationRef) => {
      const session = owners.chat(conversation)
      const entries = session.path()
      const live = reader?.id === conversation.id ? undefined : liveOf(session, entries)
      return { ...named(conversation), ...readHistory(entries, reading), ...(live && { live }) }
    }
    const threads: Orchestrator = {
      start,
      send: async (thread, { prompt, from, ...input }) => ({ ...(await ctx.turns.send(findThread(ctx, thread), { ...input, prompt: owners.sign(prompt, from) })), thread }),
      wait: (thread, until, signal) => waitThread(ctx, findThread(ctx, thread), until, signal),
      duringWait: waits.during,
      answer: createAnswer(ctx, waits, pcs, answered),
      ask: createAsk(ctx, { starters, owners, outbox }),
      async reply(thread, { prompt, from, ...input }) {
        const pc = await pcs.ownerOf(thread)
        const message = { ...input, prompt: owners.sign(prompt, from) }
        if (pc) return pcs.call(pc, threadForward, { session: thread, ...message })
        return { ...(await ctx.turns.send(findThread(ctx, thread), message)), thread }
      },
      read,
      item: (conversation, item, offset) => ({ ...named(conversation), ...readItem(owners.chat(conversation).path(), item, offset) }),
      starterOf: starters.starterOf,
      elsewhere: starters.elsewhere,
      started: starters.owned,
      sign: owners.sign,
      label: owners.label,
      owner: owners.register,
      hierarchy: hierarchy.register,
      parentOf: hierarchy.parentOf,
      hasChildren: hierarchy.hasChildren,
      actingOf: hierarchy.actingOf,
      working,
    }
    ctx.provide(orchestrator, threads)
    const stopped = new Set<string>()
    const sendAway = createAway(ctx, pcs, reportFinished(ctx, { starters, assignments, waits, owners, stopped, answered, outbox }))
    stopSubagents(ctx, starters, sendAway, stopped)
    archiveSubagents(ctx, starters, sendAway)
    removeSubagents(ctx, starters, sendAway)
    serveThreads(ctx, { threads, start, pcs, waits, outbox, remove: (thread, pc) => removeStarted(ctx, starters, thread, pc) })
  },
})
