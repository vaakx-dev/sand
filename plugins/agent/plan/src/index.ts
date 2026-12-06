import { agentRemove, agents } from '@sand/agents/contract'
import { systemParts } from '@sand/compaction/contract'
import type { Conversation } from '@sand/engine/contract'
import type { Actor } from '@sand/host-hub/contract'
import { failure } from '@sand/orchestrator/contract'
import { paths } from '@sand/paths/contract'
import { promptSections } from '@sand/prompt/contract'
import { stepPrepare } from '@sand/provider-threads/contract'
import { server, type Server } from '@sand/server/contract'
import { tools } from '@sand/tools/contract'
import { joinDisposers, keyedSerial } from '@sand/util'
import { writeAtomic } from '@sand/util/fs'
import { definePlugin } from 'drydock'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { type PlanChange, planChangeWire, planEdit, planLimit, planRead } from './contract'
import { planSection, planSectionLength } from './prompt'
import { replaced } from './replace'
import { agentPlanTool } from './tools'

function actorOf({ owner, id }: Conversation): Actor {
  return { owner, id }
}

export default definePlugin({
  name: 'agent-plan',
  description:
    "Keeps each agent's plan of its work as one Markdown file that the agent writes through its tools and the user can read and edit, and keeps the plan in the agent's context, briefing it again when someone else changes it",
  inject: { agents, paths },
  apply(ctx) {
    const seen = new Map<string, string>()
    const oneAtATime = keyedSerial()
    let hub: Server | undefined

    const folderOf = (id: string) => join(ctx.paths.home, 'agents', id)

    const agentOf = (agent: string | undefined, actor: Actor | undefined) => {
      const id = agent ?? actor?.id
      if (!id) throw failure('invalid_request', 'Name the agent')
      if (!ctx.agents.get(id)) throw failure('not_found', `No agent ${id}`)
      return id
    }

    const read = async (agent: string) => {
      const file = Bun.file(join(folderOf(agent), 'plan.md'))
      return (await file.exists()) ? file.text() : ''
    }

    const write = async (agent: string, text: string) => {
      const folder = folderOf(agent)
      await mkdir(folder, { recursive: true })
      await writeAtomic(join(folder, 'plan.md'), text)
    }

    const brief = async (agent: string) => {
      const text = await read(agent)
      seen.set(agent, text)
      return planSection(text)
    }

    const changedElsewhere = async (agent: string) => seen.get(agent) !== (await read(agent))

    const nextPlan = (before: string, change: PlanChange) => {
      const next = 'text' in change ? change.text : replaced(before, change.edits)
      if (next.length > planLimit) {
        throw failure('invalid_request', `The plan would be ${next.length.toLocaleString('en')} characters; the limit is ${planLimit.toLocaleString('en')}`)
      }
      return next
    }

    const knowsResult = (agent: string, before: string, change: PlanChange, actor: Actor | undefined) =>
      actor?.id === agent && ('text' in change || seen.get(agent) === before)

    const edit = async (change: PlanChange, actor: Actor | undefined) => {
      const id = agentOf(change.agent, actor)
      const result = await oneAtATime(id, async () => {
        const before = await read(id)
        const next = nextPlan(before, change)
        await write(id, next)
        if (knowsResult(id, before, change, actor)) seen.set(id, next)
        return { id, next }
      })
      hub?.broadcast(planChangeWire, [result.id, result.next])
      return result
    }

    ctx.on(promptSections, async (sections, conversation) =>
      ctx.agents.get(conversation.id) ? [...sections, await brief(conversation.id)] : sections,
    )
    ctx.on(stepPrepare, async (_request, conversation) =>
      (ctx.agents.get(conversation.id) && (await changedElsewhere(conversation.id))) || undefined,
    )
    ctx.on(agentRemove, id => void seen.delete(id))
    ctx.watch(systemParts, found => found?.add({ name: 'Plan', tone: 'danger', chars: planSectionLength }))
    ctx.watch(tools, found =>
      found?.register(
        agentPlanTool({
          active: conversation => Boolean(ctx.agents.get(conversation.id)),
          read: (agent, { conversation }) => read(agentOf(agent, actorOf(conversation))),
          write: async (change, { conversation }) => {
            await edit(change, actorOf(conversation))
          },
        }),
      ),
    )
    ctx.watch(server, found => {
      hub = found
      if (!found) return
      return joinDisposers(
        found.handle(planRead, ({ agent }, { actor }) => read(agentOf(agent, actor))),
        found.handle(planEdit, async (change, { actor }) => {
          await edit(change, actor)
        }),
      )
    })
  },
})
