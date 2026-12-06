import type { Effort } from '@sand/accounts/contract'
import { agents, type ChildAgentRole } from '@sand/agents/contract'
import type { Session } from '@sand/chats/contract'
import { modelSettings, type SessionSettings } from '@sand/model/contract'
import { resolve as resolvePath } from 'node:path'
import type { AgentsContext } from './context'
import type { AgentDefinition } from './contract'
import { type Does, roleOf } from './does'
import type { Resolve } from './layers'
import type { ChildLimits } from './limits'
import type { SpendTracker } from './spend'
import { agentTitle } from './title'

interface SubagentRequest {
  parent: Session
  call: string
  task: string
  label?: string
  agent?: string
  does?: Does
  childRole?: ChildAgentRole
  model?: string
  effort?: Effort
  project?: string
  folder?: string
  pc?: string
  worktree?: boolean
}

function createStart(ctx: AgentsContext, resolve: Resolve, limits: ChildLimits, spend: SpendTracker) {
  const definitionOf = async (name: string | undefined, cwd: string | undefined, project: string | null | undefined) => {
    if (name === undefined) return undefined
    const definitions = await resolve(cwd, project)
    const definition = definitions.get(name)
    if (!definition) throw new Error(`Unknown agent "${name}". ${definitions.size ? `Available: ${[...definitions.keys()].join(', ')}` : 'Leave out agent for a plain one.'}`)
    return definition
  }

  const presetOf = (definition: AgentDefinition | undefined): SessionSettings =>
    definition?.model ? definition : (ctx.get(modelSettings)?.pick('subagent') ?? {})

  return async (request: SubagentRequest) => {
    const { parent, call, task, label, project, folder, pc, worktree, childRole = 'sub' } = request
    const from = { owner: parent.owner, id: parent.id }
    const definition = await definitionOf(request.agent, parent.cwd, project ?? parent.project)
    spend.checkBudget(parent.id)
    const scope = limits.child(parent, definition?.name, definition?.tools)
    const attribution = limits.attribution(parent, childRole)
    const role = roleOf(scope.role, request.does, definition?.does)
    const preset = presetOf(definition)
    const model = request.model ?? preset.model
    const effort = request.effort ?? definition?.effort ?? preset.effort
    const title = agentTitle(label, task)

    if (childRole === 'internal') {
      const registry = ctx.get(agents)
      if (registry) {
        const created = registry.create({
          role: 'internal',
          parent: parent.id,
          name: title,
          folders: [],
          ...(folder && { cwd: pc ? folder : resolvePath(parent.cwd, folder) }),
          ...(model && { model }),
          ...(effort && { effort }),
          ...(preset.speed && { speed: preset.speed }),
        })
        const childSession = ctx.sessions.open(created.id)
        if (childSession) {
          limits.give(childSession, { ...scope, role })
          limits.attachChild(childSession, attribution)
        }
        const sent = await registry.send(created.id, task, { label: title, clientRequestId: `${from.id}:${call}`, from: parent.id })
        return { ...sent, thread: created.id }
      }
    }

    const sent = await ctx.orchestrator.start({
      prompt: task,
      title,
      ...(project && { project }),
      ...(folder && { cwd: pc ? folder : resolvePath(parent.cwd, folder) }),
      ...(worktree && { worktree }),
      ...(model && { model }),
      ...(effort && { effort }),
      ...(preset.speed && { speed: preset.speed }),
      origin: 'agent',
      clientRequestId: `${from.id}:${call}`,
      from,
      subagent: { call, limits: { ...scope, role }, ...(pc && { pc }) },
    })
    const childSession = ctx.sessions.open(sent.thread)
    if (childSession) limits.attachChild(childSession, attribution)
    return sent
  }
}

type StartSubagent = ReturnType<typeof createStart>

export { createStart }
export type { StartSubagent, SubagentRequest }
