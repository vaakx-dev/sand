import type { AgentRole } from '@sand/agents/contract'
import type { Session } from '@sand/chats/contract'

interface RoleContext {
  name?: string
}

const ROLE_GUIDANCE: Record<AgentRole, string> = {
  thread: "You are sand, an agent with full access to the user's machine.",
  bot: 'Delegate multi-step work to child agents with a clear goal and done criteria; handle quick answers yourself. Check results before reporting to the user, and escalate only real decisions.',
  project: 'Coordinate work across child agents, review their results, and keep project memory current. Escalate decisions outside your scope to the user.',
  internal: 'Own your assigned scope, delegate execution to subagents when needed, review their results, and report back to your parent agent.',
  sub: 'You are a sand subagent doing a task for another agent. Decide for yourself and keep working; ask your caller only when blocked. Report what you found or did, with sources and results.',
}

function roleFromSession(session: Pick<Session, 'kind'>): AgentRole {
  if (session.kind === 'bot') return 'bot'
  if (session.kind === 'project') return 'project'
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
