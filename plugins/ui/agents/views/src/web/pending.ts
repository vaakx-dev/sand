import type { AgentCreateInput, AgentSummary } from '@sand/agents/contract'
import { errorMessage } from '@sand/util'
import { sig } from '@vaakx-dev/vrui'
import type { BotsContext } from './context'
import { agentName, agentRoute } from './work'

interface PendingCreate {
  tempId: string
  input: AgentCreateInput
  prompt: string
  summary: AgentSummary
  error?: string
}

interface PendingHooks {
  create(input: AgentCreateInput): Promise<AgentSummary>
  send(agentId: string, prompt: string): Promise<unknown>
}

const TEMP_PREFIX = 'creating:'

function initialOf(name: string) {
  return name.trim().slice(0, 1).toUpperCase() || 'A'
}

function placeholderOf(tempId: string, input: AgentCreateInput, prompt: string): AgentSummary {
  const now = Date.now()
  const name = agentName({ name: input.name, role: input.role })
  return {
    id: tempId,
    role: input.role,
    ...(input.parent && { parent: input.parent }),
    name,
    initial: input.initial?.trim() || initialOf(name),
    color: input.color ?? 'sky',
    ...(input.group && { group: input.group }),
    computer: input.computer ?? 'this-pc',
    folders: input.folders ?? [],
    ...(input.cwd && { cwd: input.cwd }),
    paused: false,
    budget: input.budget ?? null,
    model: input.model ?? null,
    effort: null,
    speed: input.speed ?? null,
    turnsPerHour: input.turnsPerHour ?? null,
    turnsPerDay: input.turnsPerDay ?? null,
    tokensPerHour: input.tokensPerHour ?? null,
    tokensPerDay: input.tokensPerDay ?? null,
    created: now,
    updated: now,
    spent: 0,
    spentOwn: 0,
    status: 'working',
    ...(prompt && { last: { entry: tempId, role: 'user', text: prompt, at: now } }),
    talked: now,
    activeChildren: [],
    recentChildren: [],
    childCount: 0,
  }
}

function isViewing(ctx: BotsContext, id: string) {
  const current = ctx.shell.current()
  return current.kind === agentRoute && current.id === id
}

function pendingCreates(ctx: BotsContext, hooks: PendingHooks) {
  const items = sig(new Map<string, PendingCreate>())

  const set = (entry: PendingCreate) =>
    items.update(current => {
      const next = new Map(current)
      next.set(entry.tempId, entry)
      return next
    })

  const remove = (tempId: string) =>
    items.update(current => {
      if (!current.has(tempId)) return current
      const next = new Map(current)
      next.delete(tempId)
      return next
    })

  const run = (entry: PendingCreate) => {
    void hooks
      .create(entry.input)
      .then(agent => {
        if (entry.prompt) void hooks.send(agent.id, entry.prompt)
        remove(entry.tempId)
        if (isViewing(ctx, entry.tempId)) ctx.shell.open({ kind: agentRoute, id: agent.id }, { replace: true })
      })
      .catch(error => {
        if (!items.get().has(entry.tempId)) return
        set({
          ...entry,
          error: errorMessage(error),
          summary: { ...entry.summary, status: 'failed' },
        })
      })
  }

  const start = (input: AgentCreateInput, prompt: string) => {
    const tempId = `${TEMP_PREFIX}${crypto.randomUUID()}`
    const entry: PendingCreate = { tempId, input, prompt, summary: placeholderOf(tempId, input, prompt) }
    set(entry)
    run(entry)
    return tempId
  }

  const retry = (tempId: string) => {
    const existing = items.get().get(tempId)
    if (!existing) return
    const next: PendingCreate = {
      ...existing,
      error: undefined,
      summary: { ...existing.summary, status: 'working' },
    }
    set(next)
    run(next)
  }

  const dismiss = (tempId: string) => {
    const viewing = isViewing(ctx, tempId)
    remove(tempId)
    if (viewing) ctx.shell.back()
  }

  return {
    list: () => [...items.get().values()].map(entry => entry.summary),
    get: (id: string) => items.get().get(id),
    start,
    retry,
    dismiss,
  }
}

export { pendingCreates, type PendingCreate }
