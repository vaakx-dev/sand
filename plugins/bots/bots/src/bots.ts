import type { LLM, UsageRecord } from '@sand/accounts/contract'
import { type Entry, type Session, sessionEntry, type Sessions } from '@sand/chats/contract'
import { notify } from '@sand/devices-notify/contract'
import type { Ledger } from '@sand/ledger/contract'
import { type Orchestrator, workingChange } from '@sand/orchestrator/contract'
import { turnChange, type TurnInfo, type Turns, type TurnStatus } from '@sand/turns-contract/contract'
import { billedCost } from '@sand/usage/contract'
import { dollars, uuid } from '@sand/util'
import type { Context } from 'drydock'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { morningIn, recentMessages, runsIn, usageSince } from './chat'
import {
  type Bot,
  botChange,
  botFolderChange,
  botFolderRemove,
  type BotHold,
  botName,
  type BotPatch,
  botRemove,
  type Bots,
  type BotStatus,
  type BotSummary,
  changeEntry,
  type ChangeEntry,
  type ChosenComputer,
  freshColor,
  gistEntry,
  jobRemove,
  type MorningEntry,
  morningEntry,
  type NewBot,
  runEntry,
} from './contract'
import { createFolders } from './folders'
import { applyJobRun, createJobs } from './jobs'
import { lastLine, lineOf, withGist } from './last'
import { createRecords } from './records'

export interface BotsOptions {
  ledger: Ledger
  root: string
  llm: LLM
  sessions: Sessions
  turns: Turns
  working: Orchestrator['working']
}

const SUMMARY_TYPES = new Set(['message', 'usage', gistEntry, runEntry, morningEntry])

const HOME_COMPUTER: ChosenComputer = 'this-pc'

const STATUSES: Record<TurnStatus, BotStatus> = {
  running: 'working',
  waiting: 'waiting',
  completed: 'idle',
  interrupted: 'idle',
  failed: 'failed',
  lost: 'failed',
}

const initialOf = (name = '') => [...name.trim()][0]?.toUpperCase() ?? ''

const monthStart = () => {
  const date = new Date()
  date.setHours(0, 0, 0, 0)
  date.setDate(1)
  return date.getTime()
}

const pick = <T extends object>(source: T, keys: (keyof T)[]): Partial<T> => {
  const picked: Partial<T> = {}
  for (const key of keys) picked[key] = source[key]
  return picked
}

const changedKeys = (bot: Bot, patch: BotPatch) => (Object.keys(patch) as (keyof BotPatch)[]).filter(key => JSON.stringify(patch[key]) !== JSON.stringify(bot[key]))

const holdOf = ({ paused, budget }: Pick<Bot, 'paused' | 'budget'>, spent: number): BotHold | undefined => {
  if (paused) return 'paused'
  if (budget !== null && spent >= budget) return 'limit'
  return undefined
}

const withHold = (summary: BotSummary, spent: number): BotSummary => {
  const hold = holdOf(summary, spent)
  const { hold: _, ...rest } = summary
  return hold ? { ...rest, spent, hold } : { ...rest, spent }
}

const statusFrom = (turn: Pick<TurnInfo, 'status' | 'waiting'> | undefined): Pick<BotSummary, 'status' | 'waiting'> => {
  const waiting = turn?.waiting?.kind
  return { status: turn ? STATUSES[turn.status] : 'idle', ...(waiting && { waiting }) }
}

const withStatus = (summary: BotSummary, turn: Pick<TurnInfo, 'status' | 'waiting'> | undefined): BotSummary => {
  const { waiting: _, ...rest } = summary
  return { ...rest, ...statusFrom(turn) }
}

export const createBots = (ctx: Context, { ledger, root, llm, sessions, turns, working }: BotsOptions): Bots => {
  const { db, tx } = ledger
  const records = createRecords(db)
  const summaries = new Map<string, BotSummary>()
  let loaded = false
  let budgetMonth = monthStart()

  const chatOf = (bot: string) => sessions.require(bot)
  const append = (bot: string, type: string, data: unknown) => chatOf(known(bot).id).append(type, data)
  const folderOf = (id: string) => join(root, id)

  const statusOf = (chat: Session) => statusFrom(turns.current(chat) ?? turns.list(chat, undefined, 1)[0])

  const buildSummary = (bot: Bot): BotSummary => {
    const chat = chatOf(bot.id)
    const last = lastLine(recentMessages(chat), chat.latest(gistEntry))
    const spent = billedCost(usageSince(sessions, chat, budgetMonth), llm)
    const hold = holdOf(bot, spent)
    const morning = morningIn(chat)
    return {
      ...bot,
      folder: folderOf(bot.id),
      ...working(bot.id),
      talked: chat.talked,
      ...statusOf(chat),
      spent,
      ...(hold && { hold }),
      ...(last && { last }),
      jobs: jobs.list(bot.id, runsIn(sessions, chat)),
      ...(morning && { morning }),
    }
  }

  const ensureLoaded = () => {
    if (loaded) return
    loaded = true
    budgetMonth = monthStart()
    for (const bot of records.list()) summaries.set(bot.id, buildSummary(bot))
  }

  const ensureMonth = () => {
    const currentMonth = monthStart()
    if (currentMonth === budgetMonth) return false
    budgetMonth = currentMonth
    for (const [id, cached] of summaries) {
      const spent = billedCost(usageSince(sessions, chatOf(id), budgetMonth), llm)
      summaries.set(id, withHold(cached, spent))
    }
    return true
  }

  const publish = (summary: BotSummary) => {
    summaries.set(summary.id, summary)
    ctx.emit(botChange, summary)
    return summary
  }

  const updateCached = (id: string, change: (current: BotSummary) => BotSummary) => {
    ensureLoaded()
    const current = summaries.get(id)
    if (!current) return undefined
    return publish(change(current))
  }

  const jobs = createJobs(db, {
    known: bot => known(bot).id,
    runs: bot => runsIn(sessions, chatOf(bot)),
    append,
    changed: bot => void updateCached(bot, current => ({ ...current, jobs: jobs.list(bot, runsIn(sessions, chatOf(bot))) })),
    removed: job => ctx.emit(jobRemove, job),
  })
  const folders = createFolders(ledger, {
    changed: folder => ctx.emit(botFolderChange, folder),
    removed(id, unfiled) {
      for (const bot of unfiled) updateCached(bot, current => ({ ...current, folderId: null }))
      ctx.emit(botFolderRemove, id)
    },
  })

  const known = (id: string) => {
    const bot = records.get(id)
    if (!bot) throw new Error(`No bot ${id}`)
    return bot
  }

  const reached = (bot: BotSummary) => {
    const month = new Date().toLocaleDateString('en', { month: 'long' })
    const text = `Reached its monthly limit with ${dollars(bot.spent)} spent in ${month}. It starts again next month, or when you raise the limit.`
    ctx.get(notify)?.send({ kind: 'paused', title: botName(bot), text }).catch(error => ctx.report(error))
  }

  const reachedWith = (bot: BotSummary, usage: Entry) => bot.hold === 'limit' && bot.spent - billedCost([usage.data as UsageRecord], llm) < bot.budget!

  const applyEntry = (current: BotSummary, session: Session, entry: Entry): BotSummary => {
    switch (entry.type) {
      case 'message': {
        const line = lineOf(entry)
        return { ...current, talked: session.talked, ...(line && { last: line }) }
      }
      case gistEntry:
        return current.last ? { ...current, last: withGist(current.last, entry) } : current
      case 'usage': {
        if (ensureMonth()) return summaries.get(current.id) ?? current
        const cost = entry.at >= budgetMonth ? billedCost([entry.data as UsageRecord], llm) : 0
        return withHold(current, current.spent + cost)
      }
      case morningEntry:
        return { ...current, morning: { entry: entry.id, at: entry.at, ...(entry.data as MorningEntry) } }
      case runEntry:
        return { ...current, jobs: applyJobRun(current.jobs, entry) }
      default:
        return current
    }
  }

  const stopped = async (chat: Session) => {
    const turn = turns.current(chat)
    if (turn && turns.interrupt(chat, turn.id)) await turns.wait(turn.id, 'end')
  }

  const placeOnHome = (cached: BotSummary) => {
    const updated = Date.now()
    const bot: Bot = {
      id: cached.id,
      name: cached.name,
      initial: cached.initial,
      color: cached.color,
      computer: HOME_COMPUTER,
      projects: cached.projects,
      paused: cached.paused,
      budget: cached.budget,
      folderId: cached.folderId,
      created: cached.created,
      updated,
    }
    records.save(bot)
    return { ...cached, computer: HOME_COMPUTER, updated }
  }

  ctx.on(sessionEntry, (session, entry) => {
    if (session.owner !== 'bot') return
    ensureLoaded()
    const cached = summaries.get(session.id)
    if (!cached) return
    const placed = entry.type === 'message' && cached.computer === 'none' ? placeOnHome(cached) : cached
    if (!SUMMARY_TYPES.has(entry.type)) {
      if (placed !== cached) publish(placed)
      return
    }
    const after = publish(applyEntry(placed, session, entry))
    if (entry.type === 'usage' && reachedWith(after, entry)) reached(after)
  })

  ctx.on(turnChange, info => void updateCached(info.session, current => withStatus(current, info)))
  ctx.on(workingChange, id => void updateCached(id, current => ({ ...current, ...working(id) })))

  return {
    list() {
      ensureLoaded()
      ensureMonth()
      return [...summaries.values()]
    },
    get(id) {
      ensureLoaded()
      ensureMonth()
      return summaries.get(id)
    },
    create(spec: NewBot) {
      ensureLoaded()
      const now = Date.now()
      if (spec.id && summaries.has(spec.id)) throw new Error(`Bot ${spec.id} already exists`)
      const bot: Bot = {
        id: uuid(),
        name: '',
        initial: initialOf(spec.name),
        color: freshColor([...summaries.values()]),
        computer: 'none',
        projects: [],
        paused: false,
        budget: null,
        folderId: null,
        ...spec,
        created: now,
        updated: now,
      }
      mkdirSync(folderOf(bot.id), { recursive: true })
      tx(() => {
        records.save(bot)
        sessions.bot(bot.id, folderOf(bot.id))
      })
      return publish(buildSummary(bot))
    },
    update(id, patch, by) {
      ensureLoaded()
      const bot = known(id)
      const keys = changedKeys(bot, patch)
      const next: Bot = { ...bot, ...patch, updated: Date.now() }
      records.save(next)
      if (keys.length) append(id, changeEntry, { by, before: pick(bot, keys), after: pick(patch, keys) } satisfies ChangeEntry)
      const current = summaries.get(id)
      return publish(current ? withHold({ ...current, ...next }, current.spent) : buildSummary(next))
    },
    move(id, folder) {
      ensureLoaded()
      const bot = known(id)
      const next: Bot = { ...bot, folderId: folder === null ? null : folders.known(folder) }
      records.save(next)
      const current = summaries.get(id)
      return publish(current ? { ...current, folderId: next.folderId } : buildSummary(next))
    },
    async remove(id) {
      ensureLoaded()
      if (!records.get(id)) return false
      const chat = chatOf(id)
      await stopped(chat)
      await sessions.remove(chat.id)
      tx(() => {
        jobs.forget(id)
        records.remove(id)
      })
      summaries.delete(id)
      rmSync(folderOf(id), { recursive: true, force: true })
      ctx.emit(botRemove, id)
      return true
    },
    folder: folderOf,
    jobs: jobs.service,
    folders: folders.service,
  }
}
