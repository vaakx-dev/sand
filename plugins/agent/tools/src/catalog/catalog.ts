import type { ToolSpec } from '@sand/accounts/contract'
import type { Message, ToolCallBlock } from '@sand/chats/contract'
import type { Conversation, ConversationRole } from '@sand/engine/contract'
import {
  findName,
  type Act,
  type Allow,
  type DefaultLoad,
  type Gate,
  type GroupState,
  type Offer,
  type Secrets,
  type Tool,
  type ToolGroup,
  type ToolLoad,
  type ToolMeta,
  type Tools,
} from '../contract'
import { actOf, run } from '../run'
import type { Choices } from './choices'
import { findTool } from './find'
import { foundIn } from './found'
import { hintText } from './hint'
import { callerSite, checkName } from './names'
import { inScope } from './scope'
import { spec } from './spec'

const byName = (a: Tool, b: Tool) => a.name.localeCompare(b.name)

const UNGROUPED: ToolGroup = { name: 'other', label: 'Other', summary: 'other tools', load: 'on-demand' }

const metaOf = ({ name, group, needs, effect }: Tool): ToolMeta => ({ name, group, needs, effect })

export const createCatalog = (
  choices: Choices,
  changed: () => void,
  roleOf: (conversation: Conversation) => ConversationRole = conversation => conversation.role ?? 'thread',
) => {
  const registered = new Map<Tool, string>()
  const groups = new Map<string, ToolGroup>()
  const offers = new Set<Offer>()
  const allows = new Set<Allow>()
  const defaultLoads = new Set<DefaultLoad>()
  const loadedIn = new Map<string, ReadonlySet<string>>()
  const hintedIn = new Map<string, ReadonlySet<string>>()
  let gated: Gate | undefined
  let version = 0
  let finder: { version: number; deferred: Tool[]; spec: ToolSpec } | undefined

  const chosen = (group: ToolGroup) => choices.get(group.name) ?? group.load

  const groupOf = (tool: Tool) => (tool.group ? groups.get(tool.group) : undefined)

  const tools = () => [...registered.keys()]

  const loadOf = (tool: Tool, conversation: Conversation): ToolLoad => {
    const meta = metaOf(tool)
    for (const resolve of defaultLoads) {
      const load = resolve(meta, conversation)
      if (load !== undefined) return load
    }
    if (tool.always?.includes(roleOf(conversation))) return 'always'
    const group = groupOf(tool)
    return group ? chosen(group) : 'always'
  }

  const states = (): GroupState[] => {
    const members = Map.groupBy(tools(), tool => tool.group)
    return [...groups.values()]
      .sort((a, b) => a.label.localeCompare(b.label))
      .map(group => ({
        ...group,
        chosen: chosen(group),
        tools: [...new Set((members.get(group.name) ?? []).map(tool => tool.name))].sort(),
      }))
  }

  const blockedIn = (scoped: Tool[]) => {
    const usableNames = new Set(scoped.map(tool => tool.name))
    const usableGroups = new Set(scoped.map(tool => tool.group))
    const closedTools = tools().filter(tool => !usableNames.has(tool.name)).map(tool => [tool.name, tool.name] as const)
    const closedGroups = [...groups.keys()].filter(name => !usableGroups.has(name)).map(name => [name, `The ${name} group`] as const)
    return new Map([...closedTools, ...closedGroups])
  }

  const grouped = (listedTools: Tool[], fallback?: ToolGroup) =>
    listedTools.flatMap(tool => {
      const group = groupOf(tool) ?? fallback
      return group ? [{ tool, group }] : []
    })

  const find = (scoped: Tool[], conversation: Conversation) =>
    findTool({
      candidates: grouped(listed(scoped, 'on-demand', conversation), UNGROUPED),
      present: grouped(listed(scoped, 'always', conversation)),
      loaded: loadedIn.get(conversation.id) ?? new Set(),
      blocked: blockedIn(scoped),
    })

  const invalidate = () => {
    version++
    changed()
  }

  const changes = (apply: () => void) => {
    apply()
    invalidate()
  }

  const register = (tool: Tool) => {
    const site = callerSite()
    checkName(tool, site, registered)
    changes(() => registered.set(tool, site))
    return () => changes(() => registered.delete(tool))
  }

  const group = (value: ToolGroup) => {
    changes(() => groups.set(value.name, value))
    return () => changes(() => groups.get(value.name) === value && groups.delete(value.name))
  }

  const listed = (scoped: Tool[], load: ToolLoad, conversation: Conversation) => scoped.filter(tool => loadOf(tool, conversation) === load).sort(byName)

  const offered = (conversation: Conversation) => [...new Set([...offers].flatMap(offer => offer(conversation)))]

  const fixedAct = (tool: Tool): Act | undefined => (tool.act ? undefined : { effect: tool.effect ?? 'run' })

  const allowed = (conversation: Conversation) => (tool: Tool) => {
    const meta = metaOf(tool)
    const act = fixedAct(tool)
    return [...allows].every(allow => allow(meta, conversation, act))
  }

  const allowedAct = (tool: Tool, conversation: Conversation) => {
    const meta = metaOf(tool)
    return (act: Act) => [...allows].every(allow => allow(meta, conversation, act))
  }

  const usable = (conversation: Conversation) =>
    inScope(
      tools().filter(tool => loadOf(tool, conversation) !== 'off').filter(allowed(conversation)),
      conversation,
      offered(conversation),
    )

  const specs = (messages: Message[], conversation: Conversation): ToolSpec[] => {
    const scoped = usable(conversation)
    const deferred = listed(scoped, 'on-demand', conversation)
    const found = foundIn(messages)
    loadedIn.set(conversation.id, found)
    const always = listed(scoped, 'always', conversation).map(spec)
    if (!deferred.length) return always
    const previous = finder
    if (previous?.version !== version || previous.deferred.length !== deferred.length || deferred.some((tool, i) => tool !== previous.deferred[i])) {
      finder = { version, deferred, spec: spec(find(scoped, conversation)) }
    }
    return [
      ...always,
      finder!.spec,
      ...deferred.map(tool => ({ ...spec(tool), deferred: { found: found.has(tool.name) } })),
    ]
  }

  const resolve = (name: string, conversation: Conversation) => {
    const scoped = usable(conversation)
    return name === findName ? find(scoped, conversation) : scoped.find(tool => tool.name === name)
  }

  const unloaded = (names: string[], conversation: Conversation) => {
    const loaded = loadedIn.get(conversation.id) ?? new Set()
    const hinted = hintedIn.get(conversation.id) ?? new Set()
    return grouped(listed(usable(conversation), 'on-demand', conversation), UNGROUPED).filter(
      ({ tool, group }) => names.includes(tool.name) && !loaded.has(tool.name) && !hinted.has(group.name),
    )
  }

  const hintFor = (conversation: Conversation) => (tool: Tool, input: unknown) => {
    const hint = tool.hint?.(input, conversation)
    const pending = hint ? unloaded(hint.tools, conversation) : []
    if (!hint || !pending.length) return undefined
    const groupNames = [...new Set(pending.map(({ group }) => group.name))]
    hintedIn.set(conversation.id, new Set([...(hintedIn.get(conversation.id) ?? []), ...groupNames]))
    return hintText({ tools: pending.map(({ tool }) => tool.name), groups: groupNames, purpose: hint.purpose })
  }

  const secrets = (): Secrets =>
    tools().reduce((found, { name, secret }) => (secret?.length ? found.set(name, [...new Set([...(found.get(name) ?? []), ...secret])]) : found), new Map<string, string[]>())

  const notes = (conversation: Conversation) => usable(conversation).flatMap(tool => (tool.environment ? [tool.environment] : []))

  const names = (conversation: Conversation) => [...usable(conversation).map(tool => tool.name), findName]

  const effect = (call: ToolCallBlock, conversation: Conversation) => {
    const tool = resolve(call.name, conversation)
    if (!tool || call.malformed !== undefined) return undefined
    const parsed = tool.input.safeParse(call.input)
    return parsed.success ? actOf(tool, parsed.data, conversation).effect : undefined
  }

  const service: Tools = {
    register,
    secrets,
    group,
    offer(offer) {
      changes(() => offers.add(offer))
      return () => changes(() => offers.delete(offer))
    },
    gate(gate) {
      if (gated) throw new Error('Tool calls already have a gate')
      gated = gate
      return () => {
        if (gated === gate) gated = undefined
      }
    },
    restrict(allow) {
      changes(() => allows.add(allow))
      return () => changes(() => allows.delete(allow))
    },
    defaults(resolver) {
      changes(() => defaultLoads.add(resolver))
      return () => changes(() => defaultLoads.delete(resolver))
    },
    groups: states,
    async choose(name, load) {
      if (!groups.has(name)) throw new Error(`No tool group named "${name}"`)
      await choices.set(name, load)
      invalidate()
    },
    specs,
    notes,
    names,
    parallel: (call, conversation) => resolve(call.name, conversation)?.parallel === true,
    effect,
    run: (call, context) => {
      const tool = resolve(call.name, context.conversation)
      return run(tool, call, context, {
        gate: tool?.relay ? undefined : gated,
        allowed: tool ? allowedAct(tool, context.conversation) : () => true,
        hint: hintFor(context.conversation),
      })
    },
  }
  return service
}
