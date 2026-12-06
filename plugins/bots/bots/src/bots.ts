import type { LLM } from '@sand/accounts/contract'
import { type Entry, type Session, sessionEntry, type Sessions } from '@sand/chats/contract'
import { notify } from '@sand/devices-notify/contract'
import type { Ledger } from '@sand/ledger/contract'
import { createSpend, type Spend } from '@sand/metering'
import type { Asked, ModelSettings } from '@sand/model/contract'
import { type Orchestrator, workingChange } from '@sand/orchestrator/contract'
import { turnChange, type TurnInfo, type Turns, type TurnStatus } from '@sand/turns-contract/contract'
import { uuid } from '@sand/util'
import type { Context } from 'drydock'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { morningIn, recentMessages, runsIn } from './chat'
import {
  type Bot,
  type BotCaps,
  botChange,
  botFolderChange,
  botFolderRemove,
  type BotLimit,
  botName,
  type BotPatch,
  botRemove,
  type Bots,
  type BotSettings,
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
  stopsWork,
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
  starterOf: Orchestrator['starterOf']
  models: ModelSettings
  caps: BotCaps
}

const SUMMARY_TYPES = new Set(['message', 'settings', gistEntry, runEntry, morningEntry])

const LONGEST_TIMER_MS = 86_400_000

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

const pick = <T extends object>(source: T, keys: (keyof T)[]): Partial<T> => {
  const picked: Partial<T> = {}
  for (const key of keys) picked[key] = source[key]
  return picked
}

const changedKeys = (before: BotSummary, after: BotSummary, patch: BotPatch) =>
  (Object.keys(patch) as (keyof BotPatch)[]).filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]))

const settingsAsked = ({ model, effort, speed }: BotPatch): Asked => ({ model, effort, speed })

const withoutSettings = <T extends BotPatch>({ model: _model, effort: _effort, speed: _speed, ...profile }: T) => profile

const statusFrom = (turn: Pick<TurnInfo, 'status' | 'waiting'> | undefined): Pick<BotSummary, 'status' | 'waiting'> => {
  const waiting = turn?.waiting?.kind
  return { status: turn ? STATUSES[turn.status] : 'idle', ...(waiting && { waiting }) }
}

const withStatus = (summary: BotSummary, turn: Pick<TurnInfo, 'status' | 'waiting'> | undefined): BotSummary => {
  const { waiting: _, ...rest } = summary
  return { ...rest, ...statusFrom(turn) }
}

const withSpend = ({ hold: _hold, limit: _limit, ...summary }: BotSummary, spend: Spend): BotSummary => ({ ...summary, ...spend })

const spendKey = ({ spent, spentOwn, hold, limit }: BotSummary) => JSON.stringify([spent, spentOwn, hold, limit])

export const createBots = (ctx: Context, { ledger, root, llm, sessions, turns, working, starterOf, models, caps }: BotsOptions): Bots => {
  const { db, tx } = ledger
  const records = createRecords(db)
  const summaries = new Map<string, BotSummary>()
  const spend = createSpend<Bot>({
    llm,
    sessions,
    caps,
    ownerOf: place => (place.kind === 'bot' ? place.id : undefined),
    parentSessionOf: place => place.parent ?? starterOf(place.id)?.id,
    modelOf: bot => models.select(chatOf(bot))?.model,
  })
  let loaded = false
  let recheck: Timer | undefined

  const chatOf = (bot: string) => sessions.require(bot)
  const append = (bot: string, type: string, data: unknown) => chatOf(known(bot).id).append(type, data)
  const folderOf = (id: string) => join(root, id)

  const statusOf = (chat: Session) => statusFrom(turns.current(chat) ?? turns.list(chat, undefined, 1)[0])

  const settingsOf = (chat: Session): BotSettings => {
    const { current, next } = models.state(chat)
    const { model = null, effort = null, speed = null } = (next ?? current).chosen
    return { model, effort, speed }
  }

  const buildSummary = (bot: Bot): BotSummary => {
    const chat = chatOf(bot.id)
    const last = lastLine(recentMessages(chat), chat.latest(gistEntry))
    const morning = morningIn(chat)
    return {
      ...bot,
      ...settingsOf(chat),
      folder: folderOf(bot.id),
      ...working(bot.id),
      talked: chat.talked,
      ...statusOf(chat),
      ...spend.of(bot),
      ...(last && { last }),
      jobs: jobs.list(bot.id, runsIn(sessions, chat)),
      ...(morning && { morning }),
    }
  }

  const publish = (summary: BotSummary) => {
    summaries.set(summary.id, summary)
    ctx.emit(botChange, summary)
    return summary
  }

  const nextCheck = () => Math.min(spend.renewsAt(), ...[...summaries.values()].flatMap(bot => (bot.limit ? [bot.limit.until] : [])))

  const schedule = () => {
    clearTimeout(recheck)
    recheck = setTimeout(renew, Math.min(Math.max(nextCheck() - Date.now(), 0), LONGEST_TIMER_MS))
  }

  const remeter = (ids: Iterable<string>) => {
    const changed = [...new Set(ids)]
      .flatMap(id => {
        const before = summaries.get(id)
        return before ? [{ before, after: withSpend(before, spend.of(before)) }] : []
      })
      .filter(({ before, after }) => spendKey(before) !== spendKey(after))
    for (const { after } of changed) publish(after)
    schedule()
    return changed
  }

  function renew() {
    spend.renew()
    remeter(summaries.keys())
  }

  const ensureLoaded = () => {
    if (loaded) return
    loaded = true
    const bots = records.list()
    spend.load()
    for (const bot of bots) summaries.set(bot.id, buildSummary(bot))
    schedule()
  }

  ctx.effect(() => () => clearTimeout(recheck))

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

  const reached = (bot: BotSummary, limit: BotLimit) => {
    const text = `${limit.reason}. Its work waits until the limit clears or you raise it.`
    ctx.get(notify)?.routeAttention({ agentId: bot.id, role: 'bot' }, { kind: 'paused', title: botName(bot), text }).catch(error => ctx.report(error))
  }

  const charge = (entry: Entry) => {
    ensureLoaded()
    const payer = spend.add(entry)
    if (!payer) return
    for (const { before, after } of remeter([payer])) if (after.limit && !before.limit) reached(after, after.limit)
  }

  const applyEntry = (current: BotSummary, session: Session, entry: Entry): BotSummary => {
    switch (entry.type) {
      case 'message': {
        const line = lineOf(entry)
        return { ...current, talked: session.talked, ...(line && { last: line }) }
      }
      case 'settings':
        return { ...current, ...settingsOf(session) }
      case gistEntry:
        return current.last ? { ...current, last: withGist(current.last, entry) } : current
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
    records.save({ ...known(cached.id), computer: HOME_COMPUTER, updated })
    return { ...cached, computer: HOME_COMPUTER, updated }
  }

  const remove = async (id: string): Promise<boolean> => {
    ensureLoaded()
    const bot = records.get(id)
    if (!bot) return false
    const chat = chatOf(id)
    await stopped(chat)
    await sessions.remove(chat.id)
    tx(() => {
      jobs.forget(id)
      records.remove(id)
    })
    summaries.delete(id)
    spend.forget(id)
    rmSync(folderOf(id), { recursive: true, force: true })
    ctx.emit(botRemove, id)
    return true
  }

  const botEntry = (session: Session, entry: Entry) => {
    ensureLoaded()
    const cached = summaries.get(session.id)
    if (!cached) return
    const placed = entry.type === 'message' && cached.computer === 'none' ? placeOnHome(cached) : cached
    if (SUMMARY_TYPES.has(entry.type)) publish(applyEntry(placed, session, entry))
    else if (placed !== cached) publish(placed)
  }

  const held = (session: string) => {
    ensureLoaded()
    const payer = spend.payerOf(session)
    const bot = payer && summaries.get(payer)
    if (!bot) return false
    return bot.id === session ? bot.hold !== undefined : stopsWork(bot)
  }

  ctx.on(sessionEntry, (session, entry) => {
    if (entry.type === 'usage') charge(entry)
    if (session.owner === 'bot') botEntry(session, entry)
  })

  ctx.on(turnChange, info => void updateCached(info.session, current => withStatus(current, info)))
  ctx.on(workingChange, id => void updateCached(id, current => ({ ...current, ...working(id) })))

  return {
    list() {
      ensureLoaded()
      return [...summaries.values()]
    },
    get(id) {
      ensureLoaded()
      return summaries.get(id)
    },
    held,
    create(spec: NewBot) {
      ensureLoaded()
      const now = Date.now()
      if (spec.id && summaries.has(spec.id)) throw new Error(`Bot ${spec.id} already exists`)
      const settings = models.match(settingsAsked(spec))
      const bot: Bot = {
        id: uuid(),
        name: '',
        initial: initialOf(spec.name),
        color: freshColor([...summaries.values()]),
        computer: 'none',
        paused: false,
        budget: null,
        folderId: null,
        turnsPerHour: null,
        turnsPerDay: null,
        tokensPerHour: null,
        tokensPerDay: null,
        ...withoutSettings(spec),
        created: now,
        updated: now,
      }
      mkdirSync(folderOf(bot.id), { recursive: true })
      tx(() => {
        records.save(bot)
        sessions.bot(bot.id, folderOf(bot.id))
      })
      models.change(chatOf(bot.id), settings)
      return publish(buildSummary(bot))
    },
    update(id, patch, by) {
      ensureLoaded()
      const bot = known(id)
      const before = summaries.get(id) ?? buildSummary(bot)
      const settings = models.match(settingsAsked(patch), before.model ?? undefined)
      const next: Bot = { ...bot, ...withoutSettings(patch), updated: Date.now() }
      records.save(next)
      const chat = chatOf(id)
      models.change(chat, settings)
      const after = publish(withSpend({ ...before, ...next, ...settingsOf(chat) }, spend.of(next)))
      const keys = changedKeys(before, after, patch)
      if (keys.length) append(id, changeEntry, { by, before: pick(before, keys), after: pick(patch, keys) } satisfies ChangeEntry)
      schedule()
      return after
    },
    move(id, folder) {
      ensureLoaded()
      const bot = known(id)
      const next: Bot = { ...bot, folderId: folder === null ? null : folders.known(folder) }
      records.save(next)
      const current = summaries.get(id)
      return publish(current ? { ...current, folderId: next.folderId } : buildSummary(next))
    },
    remove,
    folder: folderOf,
    jobs: jobs.service,
    folders: folders.service,
  }
}
