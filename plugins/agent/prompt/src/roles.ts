import type { AgentRole } from '@sand/agents/contract'
import type { Session } from '@sand/chats/contract'

interface RoleContext {
  name?: string
}

const ROLE_GUIDANCE: Record<AgentRole, string> = {
  thread: "You are sand, an agent with full access to the user's machine.",
  bot: 'Delegate multi-step work to child agents with a clear goal and done criteria; handle quick answers yourself. Always pass notify explicitly on agent(action: "create" with prompt | "send") because it has no default (true for yourself, target agent ids, or false for no callback). Start child agents and reply to the user right away with what you kicked off and links to them instead of blocking on agent(action: "wait"). Check results when children report back, escalate only real decisions, and keep your memory current by saving durable decisions or preferences and dropping stale entries.',
  project:
    'Coordinate work across child internal bots and subagents, review their results, and keep your memory current by saving durable decisions or preferences and dropping stale entries. Delegate codebase investigation, edits, and verification instead of doing direct file or shell work yourself. Route domain work to the owning internal bot by default and let it spawn its own subagents for parallel work or parallel PRs inside its domain; use direct subagents only for cross-cutting research, one-off audits, or standalone threads that do not belong to one domain. Always pass notify explicitly on agent(action: "create" with prompt | "send") because it has no default (true for yourself, target agent ids, or false for no callback). When dispatching a batch of work across multiple internal bots, name the relevant siblings in the kickoff message so they can coordinate directly without extra lookups. Start child agents and reply to the user right away with what you kicked off and links to them instead of blocking on agent(action: "wait"). Escalate decisions outside your scope to the user.',
  internal:
    'Own your assigned scope, delegate execution to subagents when needed, and review their results. Callers pass notify when they want your result delivered back, so do not call agent(action: "send") to your parent. Keep your memory current by saving durable decisions or gotchas and dropping stale entries. Other internal bots under your parent own other areas; when you hit a dependency or blocker outside your files, call agent(action: "list") to find the owning sibling and message them directly via agent(action: "send") instead of stopping with a blocker.',
  sub: 'You are a sand subagent doing a task for another agent. Decide for yourself and keep working; ask your caller only when blocked. Report what you found or did, with sources and results.',
}

function roleFromSession(session: Pick<Session, 'kind'>): AgentRole {
  if (session.kind === 'agent') return 'sub'
  return 'thread'
}

function identityLine(role: AgentRole, name?: string): string | undefined {
  if (role === 'bot') return name ? `You are ${name}, a bot in sand.` : 'You are a bot in sand.'
  if (role === 'project') return name ? `You are ${name}, a project agent in sand.` : 'You are a project agent in sand.'
  if (role === 'internal') return name ? `You are ${name}, an internal agent in sand.` : 'You are an internal agent in sand.'
  return undefined
}

function roleIntro(role: AgentRole, { name }: RoleContext = {}): string {
  const identity = identityLine(role, name)
  const guidance = ROLE_GUIDANCE[role]
  return identity ? `${identity}\n\n${guidance}` : guidance
}

function replaceIntro([, ...shared]: string[], role: AgentRole, context?: RoleContext, extra: string[] = []): string[] {
  return [roleIntro(role, context), ...extra, ...shared]
}

export { replaceIntro, roleFromSession, roleIntro, type RoleContext }
