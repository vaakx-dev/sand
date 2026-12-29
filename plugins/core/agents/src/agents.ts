import type { LLM } from '@sand/accounts/contract'
import { type ChatKind, type Entry, type Session, sessionEntry, sessionRemove, sessionUpdate, type Sessions, signedPrompt } from '@sand/chats/contract'
import { turnChange, turnHold, type SendResult, type TurnInfo, type Turns, type TurnStatus, type WaitReason, type WaitUntil } from '@sand/engine/contract'
import { backgroundJobs, jobEnd, jobStart, type BackgroundJobs, type Job } from '@sand/jobs/contract'
import type { Ledger } from '@sand/ledger/contract'
import { createSpend, type Spend } from './metering/spend'
import { modelSettingsChange, type Asked, type ModelSettings } from '@sand/model/contract'
import { uuid } from '@sand/util'
import type { Context } from 'drydock'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import {
  type ActiveDescendantSummary,
  type AgentCaps,
  type AgentChildSummary,
  type AgentCreateInput,
  type AgentDetails,
  type AgentNotify,
  type AgentRole,
  type AgentSendOptions,
  type AgentSettings,
  type AgentStatus,
  type AgentSummary,
  type AgentUpdatePatch,
  type AgentWaitResult,
  agentChange,
  agentNotify,
  agentRemove,
  type Agents,
  type ChildAgentRole,
  freshColor,
  isChildRole,
  stopsWork,
  subagentName,
} from './contract'
import { readHeads } from './heads'
import { ChildIndex, FamilyIndex } from './projection'
import { HopGuard } from './hops'
import { lastLine, lineOf } from './last'
import { createRecords, type AgentRecord } from './records'
import { discoverTargets, isActiveStatus, validateCreateRole, validateRoleTransition } from './rules'

interface AgentsOptions {
  ledger: Ledger
  root: string
  llm: LLM
  sessions: Sessions
  turns: Turns
  models: ModelSettings
  caps?: AgentCaps
}

interface ActiveSubagent {
  id: string
  parent: string
  name: string
  status: AgentStatus
  waiting?: WaitReason['kind']
  started: number
}

interface RunningJob {
  id: string
  parent: string
  started: number
}

const RECENT_ENTRY_LIMIT = 20
const LONGEST_TIMER_MS = 86_400_000

const TURN_STATUS_MAP: Record<TurnStatus, AgentStatus> = {
  running: 'working',
  waiting: 'waiting',
  completed: 'idle',
  interrupted: 'idle',
  failed: 'failed',
  lost: 'failed',
}

const ROLE_CHAT_KIND: Record<AgentRole, ChatKind> = {
  thread: 'thread',
  bot: 'agent',
  sub: 'agent',
}

function initialOf(name = ''): string {
  return [...name.trim()][0]?.toUpperCase() ?? ''
}

function settingsAsked({ model, effort, speed }: Pick<AgentUpdatePatch, 'model' | 'effort' | 'speed'>): Asked {
  return { model, effort, speed }
}

function hasSettingsPatch(patch: AgentUpdatePatch): boolean {
  return patch.model !== undefined || patch.effort !== undefined || patch.speed !== undefined
}

function sameSettings(a: AgentSettings, b: AgentSettings): boolean {
  return a.model === b.model && a.effort === b.effort && a.speed === b.speed
}

function statusFrom(turn: Pick<TurnInfo, 'status' | 'waiting'> | undefined): Pick<AgentSummary, 'status' | 'waiting'> {
  const waiting = turn?.waiting?.kind
  return { status: turn ? TURN_STATUS_MAP[turn.status] : 'idle', ...(waiting && { waiting }) }
}

function withStatus(summary: AgentSummary, turn: Pick<TurnInfo, 'status' | 'waiting'> | undefined): AgentSummary {
  const { waiting: _waiting, ...rest } = summary
  return { ...rest, ...statusFrom(turn) }
}

function withSpend({ hold: _hold, limit: _limit, ...summary }: AgentSummary, spend: Spend): AgentSummary {
  return { ...summary, ...spend }
}

function spendKey({ spent, spentOwn, hold, limit }: AgentSummary): string {
  return JSON.stringify([spent, spentOwn, hold, limit])
}

function notifyRegistration(agentId: string, clientRequestId: string, targets: string[], sent: SendResult): AgentNotify {
  if (sent.disposition === 'queued') return { requestId: sent.pending, thread: agentId, targets }
  return { requestId: clientRequestId, thread: agentId, targets, ...(sent.turn && { turn: sent.turn }) }
}

function waitReached(turn: TurnInfo, until: WaitUntil): boolean {
  return turn.ended !== undefined || (until === 'attention' && turn.status === 'waiting')
}

async function waitForTurn(
  turns: Turns,
  turnId: string,
  until: WaitUntil,
  timeoutMs: number | undefined,
  signal?: AbortSignal,
): Promise<{ turn: TurnInfo; timedOut: boolean }> {
  if (timeoutMs === undefined) {
    return { turn: await turns.wait(turnId, until, signal), timedOut: false }
  }
  const deadline = new AbortController()
  const timer = setTimeout(() => deadline.abort(), timeoutMs)
  const waitSignal = signal ? AbortSignal.any([signal, deadline.signal]) : deadline.signal
  try {
    const turn = await turns.wait(turnId, until, waitSignal)
    return { turn, timedOut: deadline.signal.aborted && !waitReached(turn, until) }
  } finally {
    clearTimeout(timer)
  }
}

function toChildSummary(
  summary: AgentSummary,
  finishedAt: number | undefined,
  activeDescendantList: ActiveDescendantSummary[],
): AgentChildSummary {
  const activeDescendants = activeDescendantList.length
  const waitingDescendants = activeDescendantList.filter(item => item.status === 'waiting').length
  return {
    id: summary.id,
    role: summary.role as ChildAgentRole,
    parent: summary.parent!,
    name: summary.name,
    initial: summary.initial,
    color: summary.color,
    status: summary.status,
    busySince: summary.busySince,
    ...(summary.waiting && { waiting: summary.waiting }),
    paused: summary.paused,
    spent: summary.spent,
    ...(summary.last && { last: summary.last }),
    created: summary.created,
    updated: summary.updated,
    talked: summary.talked,
    ...(!isActiveStatus(summary.status) && finishedAt !== undefined && { finishedAt }),
    ...(activeDescendants > 0 && { activeDescendants, activeDescendantList }),
    ...(waitingDescendants > 0 && { waitingDescendants }),
  }
}

function createBackingSession(sessions: Sessions, agent: AgentRecord, cwd: string): Session {
  const existing = sessions.open(agent.id)
  if (existing) return existing
  if (agent.role === 'thread') return sessions.thread(cwd, { id: agent.id, project: null })
  return sessions.agent({ id: agent.id, parent: agent.parent, cwd, project: null, title: agent.name })
}

function mergePatch(existing: AgentRecord, patch: AgentUpdatePatch, nextRole: AgentRole, nextParent: string | undefined, now: number): AgentRecord {
  const nextName = patch.name ?? existing.name
  const nextInitial = patch.initial ?? (patch.name !== undefined && !existing.initial ? initialOf(nextName) : existing.initial)
  const nextGroup = patch.group === null ? undefined : (patch.group ?? existing.group)
  const nextCwd = patch.cwd === null ? undefined : (patch.cwd ?? existing.cwd)
  return {
    id: existing.id,
    role: nextRole,
    ...(nextParent !== undefined && { parent: nextParent }),
    name: nextName,
    initial: nextInitial,
    color: patch.color ?? existing.color,
    ...(nextGroup !== undefined && { group: nextGroup }),
    computer: patch.computer ?? existing.computer,
    folders: patch.folders ?? existing.folders,
    ...(nextCwd !== undefined && { cwd: nextCwd }),
    paused: patch.paused ?? existing.paused,
    budget: patch.budget !== undefined ? patch.budget : existing.budget,
    turnsPerHour: patch.turnsPerHour !== undefined ? patch.turnsPerHour : existing.turnsPerHour,
    turnsPerDay: patch.turnsPerDay !== undefined ? patch.turnsPerDay : existing.turnsPerDay,
    tokensPerHour: patch.tokensPerHour !== undefined ? patch.tokensPerHour : existing.tokensPerHour,
    tokensPerDay: patch.tokensPerDay !== undefined ? patch.tokensPerDay : existing.tokensPerDay,
    created: existing.created,
    updated: now,
  }
}

async function createAgents(ctx: Context, { ledger, root, llm, sessions, turns, models, caps }: AgentsOptions): Promise<Agents> {
  const { db, tx } = ledger
  const records = createRecords(db)
  const roster = new Map<string, AgentRecord>()
  const summaries = new Map<string, AgentSummary>()
  const rosterChildren = new Map<string, Set<string>>()
  const summaryChildren = new Map<string, Set<string>>()
  const startedTimes = new Map<string, number>()

  const linkChild = (index: Map<string, Set<string>>, parent: string | undefined, id: string) => {
    if (!parent) return
    let set = index.get(parent)
    if (!set) {
      set = new Set()
      index.set(parent, set)
    }
    set.add(id)
  }

  const unlinkChild = (index: Map<string, Set<string>>, parent: string | undefined, id: string) => {
    if (!parent) return
    const set = index.get(parent)
    if (!set) return
    set.delete(id)
    if (set.size === 0) index.delete(parent)
  }

  const setRoster = (agent: AgentRecord) => {
    const prev = roster.get(agent.id)
    if (prev && prev.parent !== agent.parent) unlinkChild(rosterChildren, prev.parent, agent.id)
    roster.set(agent.id, agent)
    linkChild(rosterChildren, agent.parent, agent.id)
  }

  const deleteRoster = (id: string) => {
    const prev = roster.get(id)
    if (prev) unlinkChild(rosterChildren, prev.parent, id)
    roster.delete(id)
  }

  let overview: AgentSummary[] | undefined
  const inOverview = (agent: AgentSummary) =>
    agent.role !== 'sub' || isActiveStatus(agent.status) || !!agent.activeDescendants || !!agent.activeJobs

  const setSummary = (summary: AgentSummary) => {
    const prev = summaries.get(summary.id)
    if (prev && prev.parent !== summary.parent) unlinkChild(summaryChildren, prev.parent, summary.id)
    if (inOverview(summary) || (prev && inOverview(prev))) overview = undefined
    summaries.set(summary.id, summary)
    linkChild(summaryChildren, summary.parent, summary.id)
  }

  const deleteSummary = (id: string) => {
    const prev = summaries.get(id)
    if (prev) unlinkChild(summaryChildren, prev.parent, id)
    if (prev && inOverview(prev)) overview = undefined
    summaries.delete(id)
  }

  const rosterChildrenOf = (id: string): AgentRecord[] => {
    const ids = rosterChildren.get(id)
    if (!ids) return []
    const found: AgentRecord[] = []
    for (const childId of ids) {
      const child = roster.get(childId)
      if (child) found.push(child)
    }
    return found
  }
  const finishedTimes = new Map<string, number>()
  const children = new ChildIndex()
  const activeSubagents = new FamilyIndex<ActiveSubagent>(affectedAgents)
  const runningJobs = new FamilyIndex<RunningJob>(affectedAgents)
  const pending = new Set<string>()
  const published = new Map<string, string>()
  const pendingDirs = new Map<string, Promise<void>>()
  const hops = new HopGuard()

  let cachedList: AgentSummary[] | undefined
  let recheck: Timer | undefined

  const folderOf = (id: string) => join(root, id)

  const ensureDir = (id: string, cwd: string) => {
    const task = mkdir(cwd, { recursive: true })
      .then(() => {}, () => {})
      .finally(() => {
        if (pendingDirs.get(id) === task) pendingDirs.delete(id)
      })
    pendingDirs.set(id, task)
    return task
  }

  const chatOf = (id: string) => {
    const existing = sessions.open(id)
    if (existing) return existing
    const agent = roster.get(id)
    if (!agent) throw new Error(`No agent ${id}`)
    const cwd = agent.cwd ?? folderOf(agent.id)
    if (!agent.cwd) void ensureDir(agent.id, cwd)
    return createBackingSession(sessions, agent, cwd)
  }

  const spend = createSpend<AgentRecord>({
    llm,
    sessions,
    turns,
    caps,
    ownerOf: place => (roster.has(place.id) ? place.id : undefined),
    parentSessionOf: place => roster.get(place.id)?.parent ?? place.parent ?? undefined,
    modelOf: id => models.select(chatOf(id))?.model,
    parentOf: (agent, map) => (agent.parent ? (map ?? roster).get(agent.parent) : undefined),
    childrenOf: (id, map) => (map === undefined || map === roster ? rosterChildrenOf(id) : [...map.values()].filter(other => other.parent === id)),
  })

  function settingsOf(chat: Session): AgentSettings {
    const { current, next } = models.state(chat)
    const { model = null, effort = null, speed = null } = (next ?? current).chosen
    return { model, effort, speed }
  }

  function latestTurnOf(chat: Session): TurnInfo | undefined {
    return turns.current(chat) ?? turns.list(chat, undefined, 1)[0]
  }

  function buildNewSummary(agent: AgentRecord, chat: Session): AgentSummary {
    return {
      ...agent,
      ...settingsOf(chat),
      talked: chat.talked,
      status: 'idle',
      ...spend.of(agent, roster),
      activeChildren: [],
      recentChildren: [],
      childCount: 0,
    }
  }

  function buildBaseSummary(agent: AgentRecord, calculated = spend.of(agent, roster)): AgentSummary {
    const chat = chatOf(agent.id)
    const latest = turns.list(chat, undefined, 1)[0]
    const latestTurn = latest?.ended !== undefined ? latest : turns.current(chat)
    if (latestTurn && latestTurn.ended === undefined) startedTimes.set(agent.id, latestTurn.started)
    if (latestTurn?.ended !== undefined) finishedTimes.set(agent.id, latestTurn.ended)
    const recent = chat.page(null, { entries: RECENT_ENTRY_LIMIT }).entries
    const last = lastLine(recent)
    return {
      ...agent,
      ...settingsOf(chat),
      talked: chat.talked,
      ...statusFrom(latestTurn),
      ...calculated,
      ...(last && { last }),
      activeChildren: [],
      recentChildren: [],
      childCount: 0,
    }
  }

  function activeDescendantsOf(rootId: string): ActiveDescendantSummary[] {
    const result: ActiveDescendantSummary[] = []
    for (const child of children.snapshot(rootId).activeChildren) {
      if (isActiveStatus(child.status)) {
        const { id, name, role, parent, status, waiting } = child
        result.push({ id, name, role, parent, status, busySince: child.busySince, ...(waiting && { waiting }) })
      }
      for (const nested of child.activeDescendantList ?? []) if (roster.has(nested.id)) result.push(nested)
    }
    const subs = activeSubagents.under(rootId).sort((a, b) => b.started - a.started || b.id.localeCompare(a.id))
    for (const { id, name, parent, status, waiting, started } of subs) {
      result.push({ id, name, role: 'sub', parent, status, busySince: started, ...(waiting && { waiting }) })
    }
    return result
  }

  function indexChild(summary: AgentSummary) {
    const child = isChildRole(summary.role) && summary.parent
      ? toChildSummary(summary, finishedTimes.get(summary.id), activeDescendantsOf(summary.id))
      : undefined
    children.replace(summary.id, child)
  }

  function busyStartOf(id: string): number | undefined {
    const started = startedTimes.get(id) ?? activeSubagents.get(id)?.started
    if (started !== undefined) return started
    const summary = summaries.get(id)
    return summary ? summary.updated || summary.created : undefined
  }

  function busySinceOf(summary: AgentSummary, activeList: ActiveDescendantSummary[]): number | undefined {
    const starts: number[] = []
    if (isActiveStatus(summary.status)) {
      const own = busyStartOf(summary.id) ?? (summary.updated || summary.created)
      if (own !== undefined) starts.push(own)
    }
    for (const item of activeList) {
      const childStart = busyStartOf(item.id)
      if (childStart !== undefined) starts.push(childStart)
    }
    const jobStart = runningJobs.since(summary.id)
    if (jobStart !== undefined) starts.push(jobStart)
    return starts.length ? Math.min(...starts) : undefined
  }

  function withChildren(summary: AgentSummary): AgentSummary {
    const { model, effort, speed, talked, status, waiting, spent, spentOwn, hold, limit, last } = summary
    const partitioned = children.snapshot(summary.id)
    const activeList = activeDescendantsOf(summary.id)
    const activeSubagentsCount = activeList.filter(item => item.role === 'sub').length
    const activeDescendants = activeList.length
    const waitingDescendants = activeList.filter(item => item.status === 'waiting').length
    const activeJobs = runningJobs.count(summary.id)
    const busySince = busySinceOf(summary, activeList)
    return {
      ...roster.get(summary.id)!,
      model, effort, speed, talked, status,
      ...(waiting && { waiting }),
      spent, spentOwn,
      ...(hold && { hold }),
      ...(limit && { limit }),
      ...(last && { last }),
      ...partitioned,
      ...(activeDescendants > 0 && { activeDescendants }),
      ...(activeSubagentsCount > 0 && { activeSubagents: activeSubagentsCount }),
      ...(activeJobs > 0 && { activeJobs }),
      ...(waitingDescendants > 0 && { waitingDescendants }),
      ...(busySince !== undefined && { busySince }),
    }
  }

  function publish(summary: AgentSummary): AgentSummary {
    const enriched = withChildren(summary)
    const serialized = JSON.stringify(enriched)
    if (published.get(summary.id) === serialized) return summaries.get(summary.id)!
    setSummary(enriched)
    indexChild(enriched)
    published.set(summary.id, serialized)
    cachedList = undefined
    ctx.emit(agentChange, enriched)
    return enriched
  }

  function threadAgentFrom(session: Session): AgentRecord {
    return {
      id: session.id,
      role: 'thread',
      name: session.title,
      initial: initialOf(session.title),
      color: freshColor([...roster.values()]),
      computer: 'none',
      folders: [],
      ...(session.cwd && { cwd: session.cwd }),
      paused: false,
      budget: null,
      turnsPerHour: null,
      turnsPerDay: null,
      tokensPerHour: null,
      tokensPerDay: null,
      created: session.created,
      updated: session.talked || session.created,
    }
  }

  function adoptableThread(id: string): AgentRecord | undefined {
    const session = sessions.open(id)
    if (!session || (session.kind !== 'thread' && session.kind !== 'quick')) return undefined
    return threadAgentFrom(session)
  }

  function adoptThread(id: string): void {
    if (roster.has(id)) return
    const agent = adoptableThread(id)
    if (!agent) return
    records.save(agent)
    setRoster(agent)
    publish(buildBaseSummary(agent))
  }

  function flushAncestors() {
    function flush(id: string) {
      if (!pending.delete(id)) return
      for (const child of summaryChildren.get(id) ?? []) flush(child)
      const current = summaries.get(id)
      if (!current) return
      if (publish(current) === current && current.parent) indexChild(current)
    }
    while (pending.size) flush(pending.values().next().value!)
  }

  function refreshAncestors(ids: Iterable<string>): void {
    const scheduled = pending.size > 0
    for (const id of ids) if (summaries.has(id)) pending.add(id)
    if (!scheduled && pending.size) queueMicrotask(flushAncestors)
  }

  function parentOf(id: string): string | undefined {
    const agent = roster.get(id)
    return agent ? agent.parent : activeSubagents.get(id)?.parent ?? sessions.open(id)?.parent ?? undefined
  }

  function ancestorChain(parentId: string | undefined): string[] {
    return parentId ? [parentId, ...ancestorsOf(parentId)] : []
  }

  function affectedAgents(sessionId: string): string[] {
    return [sessionId, ...ancestorsOf(sessionId)]
  }

  function ancestorsOf(id: string): string[] {
    const result: string[] = []
    const seen = new Set<string>([id])
    let current = parentOf(id)
    while (current && !seen.has(current)) {
      seen.add(current)
      result.push(current)
      current = parentOf(current)
    }
    return result
  }

  function descendantsOf(id: string): string[] {
    const result: string[] = []
    const queue = [id]
    const seen = new Set<string>([id])
    for (const parentId of queue) {
      const children = rosterChildren.get(parentId)
      if (!children) continue
      for (const childId of children) {
        if (seen.has(childId)) continue
        seen.add(childId)
        result.push(childId)
        queue.push(childId)
      }
    }
    return result
  }

  let scheduledAt = Infinity

  function schedule(until = spend.renewsAt()): void {
    const next = Math.min(until, spend.renewsAt())
    if (next >= scheduledAt) return
    clearTimeout(recheck)
    scheduledAt = next
    const delay = Math.min(Math.max(next - Date.now(), 0), LONGEST_TIMER_MS)
    recheck = setTimeout(renew, delay)
  }

  function holdKey(summary: AgentSummary | undefined): string {
    return `${summary?.hold ?? ''}|${summary?.limit?.kind ?? ''}|${summary?.limit?.until ?? ''}|${summary?.limit?.reason ?? ''}|${summary?.limit?.stops ?? ''}`
  }

  function remeter(ids: Iterable<string>, defer?: Set<string>): void {
    const targets: { before: AgentSummary; record: AgentRecord }[] = []
    for (const id of new Set(ids)) {
      const before = summaries.get(id)
      const record = roster.get(id)
      if (before && record) targets.push({ before, record })
    }
    if (targets.length === 0) return
    const calculated = spend.ofMany(
      targets.map(target => target.record),
      roster,
    )
    const changedAncestors = new Set<string>()
    for (const { before, record } of targets) {
      const nextSpend = calculated.get(record.id)
      if (!nextSpend) continue
      const after = withSpend(before, nextSpend)
      schedule(after.limit?.until)
      if (spendKey(before) === spendKey(after)) continue
      if (defer?.has(after.id)) {
        setSummary(after)
        changedAncestors.add(after.id)
      } else {
        publish(after)
        changedAncestors.delete(after.id)
      }
      for (const ancestorId of ancestorsOf(after.id)) changedAncestors.add(ancestorId)
    }
    refreshAncestors(changedAncestors)
    schedule()
  }

  function renew(): void {
    scheduledAt = Infinity
    spend.renew()
    remeter(summaries.keys())
  }

  function syncRunningJobs(service: BackgroundJobs | undefined): void {
    const touched = new Set(runningJobs.clear())
    if (service) {
      for (const job of service.list()) {
        if (job.status !== 'running') continue
        runningJobs.set({ id: job.id, parent: job.parent, started: job.started })
        for (const id of affectedAgents(job.parent)) touched.add(id)
      }
    }
    refreshAncestors(touched)
  }

  function migrateLegacySettings(): void {
    const legacy = records.legacySettings()
    for (const { id, settings } of legacy) {
      if (!roster.has(id)) continue
      const chat = chatOf(id)
      if (!chat.latest('settings') && Object.keys(settings).length > 0) models.change(chat, settings)
      records.clearLegacySettings(id)
    }
  }

  async function load() {
    const stored = records.list()
    for (const agent of stored) setRoster(agent)
    migrateLegacySettings()
    if (!stored.length) {
      schedule()
      return
    }
    const chats = sessions.list()
    const byId = new Map(chats.map(chat => [chat.id, chat]))
    const { heads, finished } = await readHeads(db, chats, new Set(roster.keys()))
    const live = new Map(turns.live().map(turn => [turn.session, turn]))
    for (const turn of live.values()) {
      if (roster.has(turn.session)) continue
      const chat = byId.get(turn.session)
      if (!chat?.parent) continue
      activeSubagents.set({ id: chat.id, parent: chat.parent, name: chat.title || 'Subagent', started: turn.started, ...statusFrom(turn) })
    }
    await spend.load(chats)
    let deadline = performance.now() + 5
    for (const agent of stored) {
      if (performance.now() >= deadline) {
        await Bun.sleep(0)
        deadline = performance.now() + 5
      }
      const id = agent.id
      const chat = byId.get(id)
      if (!chat) {
        setSummary(buildBaseSummary(agent))
        continue
      }
      const ended = finished.get(id)
      const active = live.get(id)
      if (active) startedTimes.set(id, active.started)
      else if (ended) finishedTimes.set(id, ended.ended)
      const { model = null, effort = null, speed = null } = active ? settingsOf(chatOf(id)) : heads.get(id)?.settings ?? {}
      const last = heads.get(id)?.last
      setSummary({
        ...agent, model, effort, speed, talked: chat.talked, ...statusFrom(active ?? ended), ...spend.of(agent, roster),
        ...(last && { last }), activeChildren: [], recentChildren: [], childCount: 0,
      })
    }
    const seen = new Set<string>()
    function project(id: string) {
      if (seen.has(id)) return
      seen.add(id)
      for (const child of summaryChildren.get(id) ?? []) project(child)
      const summary = withChildren(summaries.get(id)!)
      setSummary(summary)
      indexChild(summary)
      published.set(id, JSON.stringify(summary))
      schedule(summary.limit?.until)
    }
    for (const id of summaries.keys()) {
      project(id)
      if (performance.now() < deadline) continue
      await Bun.sleep(0)
      deadline = performance.now() + 5
    }
    cachedList = undefined
    schedule()
  }

  function requireRecord(id: string): AgentRecord {
    const found = roster.get(id)
    if (!found) throw new Error(`No agent ${id}`)
    return found
  }

  function requireSummary(id: string): AgentSummary {
    const found = summaries.get(id)
    if (!found) throw new Error(`No agent ${id}`)
    return found
  }

  async function stopTurn(chat: Session): Promise<void> {
    const turn = turns.current(chat)
    if (turn && turns.interrupt(chat, turn.id)) await turns.wait(turn.id, 'end')
  }

  async function removeOne(id: string): Promise<boolean> {
    const agent = roster.get(id)
    if (!agent) return false
    const directChildren = rosterChildrenOf(id)
    for (const child of directChildren) await removeOne(child.id)
    const chat = sessions.open(id)
    if (chat) {
      await stopTurn(chat)
      if (chat.parent) sessions.update(chat.id, { parent: null })
      await sessions.remove(chat.id)
    }
    tx(() => {
      records.remove(id)
    })
    const ancestors = ancestorsOf(id)
    deleteRoster(id)
    deleteSummary(id)
    children.replace(id)
    published.delete(id)
    pending.delete(id)
    cachedList = undefined
    startedTimes.delete(id)
    finishedTimes.delete(id)
    hops.clear(id)
    spend.forget(id)
    if (!agent.cwd) {
      await pendingDirs.get(id)
      await rm(folderOf(id), { recursive: true, force: true })
    }
    ctx.emit(agentRemove, id)
    if (ancestors.length) remeter([...ancestors, ...descendantsOf(ancestors.at(-1)!)])
    refreshAncestors(ancestors)
    return true
  }

  function applySettingsChange(session: Session): void {
    const cached = summaries.get(session.id)
    if (!cached) return
    const nextSettings = settingsOf(session)
    if (sameSettings(cached, nextSettings)) return
    const updated = publish({ ...cached, ...nextSettings })
    refreshAncestors(ancestorChain(updated.parent))
  }

  function applySessionEntry(session: Session, entry: Entry): void {
    if (entry.type === 'usage') {
      const payer = spend.add(entry)
      if (payer) {
        const ancestors = ancestorsOf(payer)
        const path = [payer, ...ancestors]
        const beforeHold = new Map(path.map(id => [id, holdKey(summaries.get(id))]))
        remeter(path, new Set(ancestors))
        const cascadeRoot = [...path].reverse().find(id => {
          const record = roster.get(id)
          if (record && record.budget !== null) return true
          return beforeHold.get(id) !== holdKey(summaries.get(id))
        })
        if (cascadeRoot) remeter(descendantsOf(cascadeRoot))
      }
    }
    const cached = summaries.get(session.id)
    if (!cached) return
    if (entry.type === 'message') {
      const line = lineOf(entry)
      if (!line && cached.talked === session.talked) return
      const updated = publish({ ...cached, talked: session.talked, ...(line && { last: line }) })
      refreshAncestors(ancestorChain(updated.parent))
      return
    }
    if (entry.type === 'settings') applySettingsChange(session)
  }

  function applySubagentTurnChange(info: TurnInfo): void {
    const status = TURN_STATUS_MAP[info.status]
    if (isActiveStatus(status)) {
      const session = sessions.open(info.session)
      const parent = session?.parent ?? activeSubagents.get(info.session)?.parent
      if (!parent) return
      activeSubagents.set({
        id: info.session,
        parent,
        name: session?.title || 'Subagent',
        status,
        ...(info.waiting && { waiting: info.waiting.kind }),
        started: info.started,
      })
      refreshAncestors(ancestorChain(parent))
      return
    }
    const previous = activeSubagents.get(info.session)
    activeSubagents.delete(info.session)
    const parent = previous?.parent ?? sessions.open(info.session)?.parent ?? undefined
    if (parent) refreshAncestors(ancestorChain(parent))
  }

  function applyTurnChange(info: TurnInfo): void {
    const cached = summaries.get(info.session)
    if (!cached) {
      applySubagentTurnChange(info)
      return
    }
    activeSubagents.delete(info.session)
    if (isActiveStatus(TURN_STATUS_MAP[info.status])) startedTimes.set(info.session, info.started)
    else startedTimes.delete(info.session)
    if (info.ended !== undefined) {
      finishedTimes.set(info.session, info.ended)
      hops.clear(info.session)
    }
    const updated = publish(withStatus(cached, info))
    if (updated === cached && info.ended !== undefined) indexChild(updated)
    refreshAncestors(ancestorChain(updated.parent))
  }

  function applySessionRemove(id: string): void {
    const touched = new Set<string>()
    const previous = activeSubagents.get(id)
    const ancestors = previous ? ancestorChain(previous.parent) : ancestorsOf(id)
    if (previous) {
      activeSubagents.delete(id)
      for (const ancestorId of ancestors) touched.add(ancestorId)
    }
    for (const job of runningJobs.under(id)) {
      if (job.parent !== id) continue
      runningJobs.delete(job.id)
      touched.add(job.parent)
      for (const ancestorId of ancestors) touched.add(ancestorId)
    }
    if (touched.size) refreshAncestors(touched)
  }

  function applyJobStart(job: Job): void {
    if (job.status !== 'running') return
    runningJobs.set({ id: job.id, parent: job.parent, started: job.started })
    refreshAncestors(affectedAgents(job.parent))
  }

  function applyJobEnd(job: Job): void {
    const existing = runningJobs.get(job.id)
    runningJobs.delete(job.id)
    const parent = existing?.parent ?? job.parent
    refreshAncestors(affectedAgents(parent))
  }

  ctx.effect(() => () => {
    clearTimeout(recheck)
    pending.clear()
  })
  await load()
  ctx.watch(backgroundJobs, found => syncRunningJobs(found))
  ctx.on(sessionEntry, (session, entry) => applySessionEntry(session, entry))
  ctx.on(modelSettingsChange, session => applySettingsChange(session))
  ctx.on(sessionUpdate, session => {
    const current = summaries.get(session.id)
    if (!current || current.talked === session.talked) return
    publish({ ...current, talked: session.talked })
    refreshAncestors(ancestorChain(current.parent))
  })
  ctx.on(sessionRemove, id => applySessionRemove(id))
  ctx.on(turnChange, info => applyTurnChange(info))
  ctx.on(jobStart, job => applyJobStart(job))
  ctx.on(jobEnd, job => applyJobEnd(job))
  ctx.on(turnHold, conversation => {
    const agent = summaries.get(conversation.id)
    return agent && stopsWork(agent) ? true : undefined
  })

  const service: Agents = {
    list(filter) {
      flushAncestors()
      const all = filter?.overview ? (overview ??= [...summaries.values()].filter(inOverview)) : (cachedList ??= [...summaries.values()])
      if (!filter?.role && filter?.parent === undefined) return all
      return all.filter(agent => {
        if (filter.role && agent.role !== filter.role) return false
        if (filter.parent !== undefined && agent.parent !== filter.parent) return false
        return true
      })
    },

    get(agentId) {
      if (pending.has(agentId)) flushAncestors()
      return summaries.get(agentId)
    },

    create(input: AgentCreateInput) {
      if (input.id && roster.has(input.id)) throw new Error(`Agent ${input.id} already exists`)
      if (input.parent) adoptThread(input.parent)
      validateCreateRole(input.role, input.parent, roster)

      const now = Date.now()
      const id = input.id ?? uuid()
      const name = input.name ?? ''
      const initial = input.initial ?? initialOf(name)
      if (input.purpose && input.role !== 'sub') throw new Error('Only subagents have a purpose')
      const purpose = input.role === 'sub' ? input.purpose ?? 'worker' : undefined
      const settings = models.match(settingsAsked(input))
      const agent: AgentRecord = {
        id,
        role: input.role,
        ...(input.parent !== undefined && { parent: input.parent }),
        name,
        initial,
        color: input.color ?? freshColor([...roster.values()]),
        ...(input.group !== undefined && input.group !== null && { group: input.group }),
        computer: input.computer ?? 'none',
        folders: input.folders ?? [],
        ...(input.cwd !== undefined && input.cwd !== null && { cwd: input.cwd }),
        paused: input.paused ?? false,
        budget: input.budget ?? null,
        turnsPerHour: input.turnsPerHour ?? null,
        turnsPerDay: input.turnsPerDay ?? null,
        tokensPerHour: input.tokensPerHour ?? null,
        tokensPerDay: input.tokensPerDay ?? null,
        created: now,
        updated: now,
      }

      const cwd = agent.cwd ?? folderOf(agent.id)
      if (!agent.cwd) void ensureDir(agent.id, cwd)
      const chat = tx(() => {
        records.save(agent)
        return createBackingSession(sessions, agent, cwd)
      })
      setRoster(agent)
      spend.moved(agent.id, agent.parent)
      activeSubagents.delete(agent.id)
      models.change(chat, settings, purpose)
      if (name && chat.title !== name) sessions.update(chat.id, { title: name })
      const summary = publish(buildNewSummary(agent, chat))
      refreshAncestors(ancestorChain(agent.parent))
      schedule()
      return summary
    },

    update(agentId: string, patch: AgentUpdatePatch) {
      const existing = roster.get(agentId) ?? adoptableThread(agentId)
      if (!existing) throw new Error(`No agent ${agentId}`)
      const before = summaries.get(agentId) ?? buildBaseSummary(existing)
      const transition = patch.role !== undefined && patch.role !== existing.role
        ? validateRoleTransition(existing, patch.role, roster)
        : { role: existing.role, parent: existing.parent }

      const settings = hasSettingsPatch(patch) ? models.match(settingsAsked(patch), before.model ?? undefined) : undefined
      const next = mergePatch(existing, patch, transition.role, transition.parent, Date.now())
      records.save(next)
      setRoster(next)
      if (existing.parent !== next.parent) {
        spend.moved(agentId, next.parent)
        runningJobs.reindex(agentId)
        activeSubagents.reindex(agentId)
      }
      activeSubagents.delete(agentId)

      const chat = chatOf(agentId)
      const chatPatch: { kind?: ChatKind; parent?: string | null; title?: string } = {}
      if (next.role !== existing.role) chatPatch.kind = ROLE_CHAT_KIND[next.role]
      if (next.parent !== existing.parent) chatPatch.parent = next.parent ?? null
      if (next.name !== existing.name) chatPatch.title = next.name
      if (Object.keys(chatPatch).length > 0) sessions.update(chat.id, chatPatch)

      const { parent: _parent, group: _group, cwd: _cwd, ...beforeBase } = before
      const nextBase = withSpend({ ...beforeBase, ...next, ...settingsOf(chat) }, spend.of(next, roster))
      setSummary(nextBase)
      if (settings) models.change(chat, settings)
      const latest = summaries.get(agentId) ?? nextBase
      const updated = latest === nextBase ? publish(nextBase) : latest
      if (existing.parent && existing.parent !== next.parent) refreshAncestors(ancestorChain(existing.parent))
      if (next.parent) refreshAncestors(ancestorChain(next.parent))

      const family = [agentId, ...descendantsOf(agentId), ...ancestorsOf(agentId), ...(existing.parent ? [existing.parent, ...ancestorsOf(existing.parent)] : [])]
      if (existing.parent && existing.parent !== next.parent) family.push(...descendantsOf(existing.parent))
      remeter(family)
      return summaries.get(agentId) ?? updated
    },

    async remove(agentId: string) {
      return removeOne(agentId)
    },

    async send(agentId, prompt, options?: AgentSendOptions) {
      const summary = requireSummary(agentId)
      if (stopsWork(summary)) {
        const reason = summary.limit?.reason ?? 'Agent is paused'
        throw new Error(reason)
      }
      const from = options?.from
      if (from && from !== agentId && !service.canMessage(from, agentId)) {
        throw new Error(`Agent ${from} cannot message ${agentId}`)
      }
      if (summary.role === 'sub' && !summary.name) {
        const name = subagentName(prompt, options?.label)
        if (name) service.update(agentId, { name })
      }
      const sender = from ? summaries.get(from) : undefined
      const delivered = from ? signedPrompt(prompt, { kind: 'thread', id: from, label: sender?.name || sessions.open(from)?.title || 'Agent' }) : prompt
      const clientRequestId = options?.clientRequestId ?? uuid()
      const targets = options?.notify ? [...new Set(options.notify.filter(Boolean))] : []
      hops.enter(agentId, from)
      try {
        await pendingDirs.get(agentId)
        const sent = await turns.send(chatOf(agentId), {
          prompt: delivered,
          label: options?.label,
          fresh: options?.fresh,
          origin: from ? 'agent' : options?.origin ?? 'user',
          clientRequestId,
        })
        if (targets.length > 0) ctx.emit(agentNotify, notifyRegistration(agentId, clientRequestId, targets, sent))
        return sent
      } catch (error) {
        if (!turns.current(chatOf(agentId))) hops.clear(agentId)
        throw error
      }
    },

    stop(agentId: string, turn?: string) {
      requireRecord(agentId)
      return turns.interrupt(chatOf(agentId), turn)
    },

    async wait(agentId, options, signal): Promise<AgentWaitResult> {
      const summary = requireSummary(agentId)
      const chat = chatOf(agentId)
      const targetTurn = options?.turn ? turns.get(options.turn) : latestTurnOf(chat)
      if (!targetTurn) {
        return { agentId, status: summary.status }
      }
      const until = options?.until ?? 'end'
      let settled = targetTurn
      if (isActiveStatus(TURN_STATUS_MAP[targetTurn.status])) {
        const waited = await waitForTurn(turns, targetTurn.id, until, options?.timeoutMs, signal)
        if (waited.timedOut) {
          return { agentId, status: summaries.get(agentId)?.status ?? 'working' }
        }
        settled = waited.turn
      }
      const reply = turns.reply(chat, settled.id)
      return {
        agentId,
        status: TURN_STATUS_MAP[settled.status],
        ...(settled.waiting && { waiting: settled.waiting }),
        ...(reply !== undefined && { reply }),
        ...(settled.error && { error: settled.error }),
      }
    },

    children(agentId, role, page) {
      flushAncestors()
      const listed = children.page(agentId, page ?? {})
      return role ? listed.filter(child => child.role === role) : listed
    },

    details(agentId: string): AgentDetails | undefined {
      flushAncestors()
      const agent = summaries.get(agentId)
      if (!agent) return undefined
      return {
        agent,
        activeChildren: agent.activeChildren,
        recentChildren: agent.recentChildren,
        childCount: agent.childCount,
      }
    },

    discover(agentId: string): AgentSummary[] {
      flushAncestors()
      const agent = summaries.get(agentId)
      if (!agent) return []
      return discoverTargets(agent, [...summaries.values()])
    },

    canMessage(fromId: string, toId: string): boolean {
      return service.discover(fromId).some(target => target.id === toId)
    },
  }

  return service
}

export { createAgents, type AgentsOptions }
