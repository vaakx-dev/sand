import type { LLM } from '@sand/accounts/contract'
import { type ChatKind, type Entry, type Session, sessionEntry, sessionRemove, type Sessions, signedPrompt } from '@sand/chats/contract'
import { turnChange, turnHold, type SendResult, type TurnInfo, type Turns, type TurnStatus, type WaitReason, type WaitUntil } from '@sand/engine/contract'
import { backgroundJobs, jobEnd, jobStart, type BackgroundJobs, type Job } from '@sand/jobs/contract'
import type { Ledger } from '@sand/ledger/contract'
import { createSpend, type Spend } from '@sand/metering'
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
} from './contract'
import { HopGuard } from './hops'
import { lastLine, lineOf } from './last'
import { createRecords, type AgentRecord } from './records'
import { discoverTargets, isActiveStatus, partitionChildren, validateCreateRole, validateRoleTransition } from './rules'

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
  project: 'agent',
  internal: 'agent',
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

function createAgents(ctx: Context, { ledger, root, llm, sessions, turns, models, caps }: AgentsOptions): Agents {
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

  const setSummary = (summary: AgentSummary) => {
    const prev = summaries.get(summary.id)
    if (prev && prev.parent !== summary.parent) unlinkChild(summaryChildren, prev.parent, summary.id)
    summaries.set(summary.id, summary)
    linkChild(summaryChildren, summary.parent, summary.id)
  }

  const deleteSummary = (id: string) => {
    const prev = summaries.get(id)
    if (prev) unlinkChild(summaryChildren, prev.parent, id)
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
  const activeSubagents = new Map<string, ActiveSubagent>()
  const runningJobs = new Map<string, RunningJob>()
  const pendingDirs = new Map<string, Promise<void>>()
  const hops = new HopGuard()

  let loaded = false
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
    const latestTurn = latestTurnOf(chat)
    if (latestTurn && isActiveStatus(TURN_STATUS_MAP[latestTurn.status])) startedTimes.set(agent.id, latestTurn.started)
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
    const seen = new Set<string>([rootId])
    const visit = (parentId: string) => {
      const childIds = summaryChildren.get(parentId)
      if (!childIds || childIds.size === 0) return
      const children: AgentSummary[] = []
      for (const childId of childIds) {
        if (seen.has(childId)) continue
        const summary = summaries.get(childId)
        if (summary && isChildRole(summary.role)) children.push(summary)
      }
      if (children.length > 1) {
        children.sort(
          (a, b) =>
            Math.max(b.talked, b.updated, b.created) - Math.max(a.talked, a.updated, a.created) || b.id.localeCompare(a.id),
        )
      }
      for (const child of children) {
        seen.add(child.id)
        if (isActiveStatus(child.status)) {
          result.push({
            id: child.id,
            name: child.name,
            role: child.role as ChildAgentRole,
            parent: child.parent!,
            status: child.status,
            ...(child.waiting && { waiting: child.waiting }),
          })
        }
        visit(child.id)
      }
    }
    visit(rootId)
    if (activeSubagents.size > 0) {
      const sessionSubs = [...activeSubagents.values()]
        .filter(sub => !seen.has(sub.id) && ancestorsOf(sub.id).includes(rootId))
        .sort((a, b) => b.started - a.started || b.id.localeCompare(a.id))
      for (const sub of sessionSubs) {
        seen.add(sub.id)
        result.push({
          id: sub.id,
          name: sub.name,
          role: 'sub',
          parent: sub.parent,
          status: sub.status,
          ...(sub.waiting && { waiting: sub.waiting }),
        })
      }
    }
    return result
  }

  function runningJobsOf(rootId: string): RunningJob[] {
    const found: RunningJob[] = []
    for (const job of runningJobs.values()) {
      if (job.parent === rootId || ancestorsOf(job.parent).includes(rootId)) found.push(job)
    }
    return found
  }

  function directChildSummaries(parentId: string, role?: ChildAgentRole): AgentChildSummary[] {
    const childIds = summaryChildren.get(parentId)
    if (!childIds || childIds.size === 0) return []
    const found: AgentChildSummary[] = []
    for (const childId of childIds) {
      const summary = summaries.get(childId)
      if (!summary || !isChildRole(summary.role)) continue
      if (role && summary.role !== role) continue
      found.push(toChildSummary(summary, finishedTimes.get(summary.id), activeDescendantsOf(summary.id)))
    }
    return found
  }

  function busyStartOf(id: string): number | undefined {
    const started = startedTimes.get(id) ?? activeSubagents.get(id)?.started
    if (started !== undefined) return started
    const summary = summaries.get(id)
    return summary ? summary.updated || summary.created : undefined
  }

  function busySinceOf(summary: AgentSummary, activeList: ActiveDescendantSummary[], jobs: RunningJob[]): number | undefined {
    const starts: number[] = []
    if (isActiveStatus(summary.status)) {
      const own = busyStartOf(summary.id) ?? (summary.updated || summary.created)
      if (own !== undefined) starts.push(own)
    }
    for (const item of activeList) {
      const childStart = busyStartOf(item.id)
      if (childStart !== undefined) starts.push(childStart)
    }
    for (const job of jobs) starts.push(job.started)
    return starts.length ? Math.min(...starts) : undefined
  }

  function withChildren(summary: AgentSummary): AgentSummary {
    const {
      activeDescendants: _activeDescendants,
      activeInternal: _activeInternal,
      activeSubagents: _activeSubagents,
      activeJobs: _activeJobs,
      waitingDescendants: _waitingDescendants,
      busySince: _busySince,
      ...rest
    } = summary
    const partitioned = partitionChildren(directChildSummaries(summary.id))
    const activeList = activeDescendantsOf(summary.id)
    const activeInternal = activeList.filter(item => item.role === 'internal').length
    const activeSubagentsCount = activeList.filter(item => item.role === 'sub').length
    const activeDescendants = activeList.length
    const waitingDescendants = activeList.filter(item => item.status === 'waiting').length
    const jobs = runningJobsOf(summary.id)
    const activeJobs = jobs.length
    const busySince = busySinceOf(summary, activeList, jobs)
    return {
      ...rest,
      ...partitioned,
      ...(activeDescendants > 0 && { activeDescendants }),
      ...(activeInternal > 0 && { activeInternal }),
      ...(activeSubagentsCount > 0 && { activeSubagents: activeSubagentsCount }),
      ...(activeJobs > 0 && { activeJobs }),
      ...(waitingDescendants > 0 && { waitingDescendants }),
      ...(busySince !== undefined && { busySince }),
    }
  }

  function publish(summary: AgentSummary): AgentSummary {
    const enriched = withChildren(summary)
    setSummary(enriched)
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

  function refreshAncestors(ids: Iterable<string>): void {
    for (const ancestorId of ids) {
      const current = summaries.get(ancestorId)
      if (current) publish(current)
    }
  }

  function parentOf(id: string): string | undefined {
    return roster.get(id)?.parent ?? activeSubagents.get(id)?.parent ?? sessions.open(id)?.parent ?? undefined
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

  function nextCheck(): number {
    return Math.min(spend.renewsAt(), ...[...summaries.values()].flatMap(agent => (agent.limit ? [agent.limit.until] : [])))
  }

  function schedule(): void {
    clearTimeout(recheck)
    const delay = Math.min(Math.max(nextCheck() - Date.now(), 0), LONGEST_TIMER_MS)
    recheck = setTimeout(renew, delay)
  }

  function holdKey(summary: AgentSummary | undefined): string {
    return `${summary?.hold ?? ''}|${summary?.limit?.kind ?? ''}|${summary?.limit?.until ?? ''}|${summary?.limit?.reason ?? ''}|${summary?.limit?.stops ?? ''}`
  }

  function remeter(ids: Iterable<string>): void {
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
      if (spendKey(before) === spendKey(after)) continue
      publish(after)
      changedAncestors.delete(after.id)
      for (const ancestorId of ancestorsOf(after.id)) changedAncestors.add(ancestorId)
    }
    refreshAncestors(changedAncestors)
    schedule()
  }

  function renew(): void {
    spend.renew()
    remeter(summaries.keys())
  }

  function seedActiveSubagents(): void {
    const seen = new Set<string>(roster.keys())
    const queue = [...roster.keys()]
    for (const parentId of queue) {
      for (const child of sessions.children(parentId)) {
        if (seen.has(child.id)) continue
        seen.add(child.id)
        queue.push(child.id)
        const chat = sessions.open(child.id)
        const turn = chat ? turns.current(chat) : undefined
        if (!chat || !turn) continue
        const status = TURN_STATUS_MAP[turn.status]
        if (!isActiveStatus(status)) continue
        activeSubagents.set(chat.id, {
          id: chat.id,
          parent: parentId,
          name: chat.title || 'Subagent',
          status,
          ...(turn.waiting && { waiting: turn.waiting.kind }),
          started: turn.started,
        })
      }
    }
  }

  function syncRunningJobs(service: BackgroundJobs | undefined): void {
    const touched = new Set<string>()
    for (const job of runningJobs.values()) {
      for (const id of affectedAgents(job.parent)) touched.add(id)
    }
    runningJobs.clear()
    if (service) {
      for (const job of service.list()) {
        if (job.status !== 'running') continue
        runningJobs.set(job.id, { id: job.id, parent: job.parent, started: job.started })
        for (const id of affectedAgents(job.parent)) touched.add(id)
      }
    }
    if (loaded) refreshAncestors(touched)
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

  function ensureLoaded(): void {
    if (loaded) return
    loaded = true
    const stored = records.list()
    for (const agent of stored) setRoster(agent)
    migrateLegacySettings()
    spend.load()
    seedActiveSubagents()
    const initialSpend = spend.ofMany(stored, roster)
    for (const agent of stored) setSummary(buildBaseSummary(agent, initialSpend.get(agent.id)))
    for (const summary of summaries.values()) setSummary(withChildren(summary))
    cachedList = undefined
    schedule()
  }

  function requireRecord(id: string): AgentRecord {
    ensureLoaded()
    const found = roster.get(id)
    if (!found) throw new Error(`No agent ${id}`)
    return found
  }

  function requireSummary(id: string): AgentSummary {
    ensureLoaded()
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
    if (ancestors.length) remeter(ancestors)
    refreshAncestors(ancestors)
    return true
  }

  function applySettingsChange(session: Session): void {
    ensureLoaded()
    const cached = summaries.get(session.id)
    if (!cached) return
    const nextSettings = settingsOf(session)
    if (sameSettings(cached, nextSettings)) return
    const updated = publish({ ...cached, ...nextSettings })
    refreshAncestors(ancestorChain(updated.parent))
  }

  function applySessionEntry(session: Session, entry: Entry): void {
    ensureLoaded()
    if (entry.type === 'usage') {
      const payer = spend.add(entry)
      if (payer) {
        const ancestors = ancestorsOf(payer)
        const path = [payer, ...ancestors]
        const beforeHold = new Map(path.map(id => [id, holdKey(summaries.get(id))]))
        remeter(path)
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
      activeSubagents.set(info.session, {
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
    ensureLoaded()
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
    for (const [jobId, job] of runningJobs) {
      if (job.parent !== id) continue
      runningJobs.delete(jobId)
      touched.add(job.parent)
      for (const ancestorId of ancestors) touched.add(ancestorId)
    }
    if (loaded && touched.size) refreshAncestors(touched)
  }

  function applyJobStart(job: Job): void {
    if (job.status !== 'running') return
    ensureLoaded()
    runningJobs.set(job.id, { id: job.id, parent: job.parent, started: job.started })
    refreshAncestors(affectedAgents(job.parent))
  }

  function applyJobEnd(job: Job): void {
    ensureLoaded()
    const existing = runningJobs.get(job.id)
    runningJobs.delete(job.id)
    const parent = existing?.parent ?? job.parent
    refreshAncestors(affectedAgents(parent))
  }

  ctx.effect(() => () => clearTimeout(recheck))
  ctx.watch(backgroundJobs, found => syncRunningJobs(found))
  ctx.on(sessionEntry, (session, entry) => applySessionEntry(session, entry))
  ctx.on(modelSettingsChange, session => applySettingsChange(session))
  ctx.on(sessionRemove, id => applySessionRemove(id))
  ctx.on(turnChange, info => applyTurnChange(info))
  ctx.on(jobStart, job => applyJobStart(job))
  ctx.on(jobEnd, job => applyJobEnd(job))
  ctx.on(turnHold, conversation => {
    ensureLoaded()
    const agent = summaries.get(conversation.id)
    return agent && stopsWork(agent) ? true : undefined
  })

  const service: Agents = {
    list(filter) {
      ensureLoaded()
      const all = (cachedList ??= [...summaries.values()])
      if (!filter?.role && filter?.parent === undefined) return all
      return all.filter(agent => {
        if (filter.role && agent.role !== filter.role) return false
        if (filter.parent !== undefined && agent.parent !== filter.parent) return false
        return true
      })
    },

    get(agentId) {
      ensureLoaded()
      return summaries.get(agentId)
    },

    create(input: AgentCreateInput) {
      ensureLoaded()
      if (input.id && roster.has(input.id)) throw new Error(`Agent ${input.id} already exists`)
      if (input.parent) adoptThread(input.parent)
      validateCreateRole(input.role, input.parent, roster)

      const now = Date.now()
      const id = input.id ?? uuid()
      const name = input.name ?? ''
      const initial = input.initial ?? initialOf(name)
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
      activeSubagents.delete(agent.id)
      if (hasSettingsPatch(input)) models.change(chat, settings)
      if (name && chat.title !== name) sessions.update(chat.id, { title: name })
      const summary = publish(buildNewSummary(agent, chat))
      refreshAncestors(ancestorChain(agent.parent))
      schedule()
      return summary
    },

    update(agentId: string, patch: AgentUpdatePatch) {
      ensureLoaded()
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
      remeter(family)
      return summaries.get(agentId) ?? updated
    },

    async remove(agentId: string) {
      ensureLoaded()
      return removeOne(agentId)
    },

    async send(agentId, prompt, options?: AgentSendOptions) {
      const summary = requireSummary(agentId)
      if (stopsWork(summary)) {
        const reason = summary.limit?.reason ?? 'Agent is paused'
        throw new Error(reason)
      }
      const from = options?.from
      if (from && !service.canMessage(from, agentId)) {
        throw new Error(`Agent ${from} cannot message ${agentId}`)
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
          origin: from ? 'agent' : 'user',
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

    children(agentId: string, role?: ChildAgentRole) {
      ensureLoaded()
      return directChildSummaries(agentId, role)
    },

    details(agentId: string): AgentDetails | undefined {
      ensureLoaded()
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
      ensureLoaded()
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
