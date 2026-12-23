import { agentLimits, agents, type AgentLimits, type Agents, type AgentSummary } from '@sand/agents/contract'
import type { Session } from '@sand/chats/contract'
import type { Conversation } from '@sand/engine/contract'
import { paths } from '@sand/paths/contract'
import { tools } from '@sand/tools/contract'
import { definePlugin } from 'drydock'
import { join } from 'node:path'
import { z } from 'zod'
import { context, promptBase, promptSections } from './contract'
import { createInstructions } from './instructions'
import { roleFromSession, roleIntro } from './roles'
import { compose } from './system'

const SHARED_FILE = Bun.file(join(import.meta.dir, 'shared.md')).text()
const FINDER_NOTE =
  'Read-only mode: look and change nothing. Tools that write, delete, send or spend are blocked. Report what you find or say when something is missing.'

function folderPeers(agent: AgentSummary | undefined, registry: Agents | undefined): string[] {
  if (!registry || agent?.role !== 'bot' || !agent.group) return []
  const peers = registry
    .list({ role: 'bot' })
    .filter(other => other.id !== agent.id && other.group === agent.group)
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    .map(({ name, id, cwd }) => `- ${name} (${id})${cwd ? ` — ${cwd}` : ''}`)
  if (!peers.length) return []
  return [`# Bots in your folder (${agent.group})\n\nMessage them directly with agent_send.\n\n${peers.join('\n')}`]
}

async function limitNotes(session: Session, limits: AgentLimits | undefined): Promise<string[]> {
  if (!limits || session.kind !== 'agent') return []
  const info = limits.meta(session)
  if (!info) return []
  const rolePrompt = info.name ? await limits.rolePrompt(session, info.name) : undefined
  return [...(info.role === 'finder' ? [FINDER_NOTE] : []), ...(rolePrompt ? [`# Your role\n\n${rolePrompt}`] : [])]
}

export default definePlugin({
  name: 'prompt',
  inject: { paths, tools },
  config: z.object({ instructions: z.string().optional() }),
  apply(ctx, config) {
    let registry: Agents | undefined
    let limits: AgentLimits | undefined
    ctx.watch(agents, found => {
      registry = found
    })
    ctx.watch(agentLimits, found => {
      limits = found
    })

    const written = createInstructions(ctx.tools, ctx.paths, config.instructions)
    const shared = async (conversation: Conversation) => [(await SHARED_FILE).trimEnd(), ...(await ctx.waterfall(promptSections, [], conversation))]
    ctx.provide(context, {
      async system(session, model) {
        const agent = registry?.get(session.id)
        const role = agent?.role ?? roleFromSession(session)
        const name = agent?.name ?? (session.title || undefined)
        const peers = folderPeers(agent, registry)
        const intro = roleIntro(role, { name })
        const extra = await limitNotes(session, limits)
        const base = await ctx.waterfall(promptBase, [intro, ...peers, ...extra, ...(await shared(session))], session)
        const project = await written.project(session.cwd, session.project, role)
        return compose(written, session, model, base, [project && `# Project instructions\n\n${project}`])
      },
      tools: (session, messages) => ctx.tools.specs(messages, session),
    })
  },
})
