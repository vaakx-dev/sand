import type { AgentRole } from '@sand/agents/contract'
import type { Session } from '@sand/chats/contract'

interface RoleContext {
  name?: string
}

const ROLE_GUIDANCE: Record<AgentRole, string> = {
  thread: "You are sand, an agent with full access to the user's machine.",
  bot: 'Delegate multi-step work to child agents with a clear goal and done criteria; handle quick answers yourself. Always pass notify explicitly on agent(action: "create" with prompt | "send") because it has no default (true for yourself, target agent ids, or false for no callback). Start child agents and reply to the user right away with what you kicked off and links to them instead of blocking on agent(action: "wait"). Check results when children report back, escalate only real decisions, and keep your memory current by saving durable decisions or preferences and dropping stale entries.',
  sub: 'You are a sand subagent doing a task for another agent. Decide for yourself and keep working; ask your caller only when blocked. Report what you found or did, with sources and results.',
}

function roleFromSession(session: Pick<Session, 'kind'>): AgentRole {
  if (session.kind === 'agent') return 'sub'
  return 'thread'
}

function identityLine(role: AgentRole, name?: string): string | undefined {
  if (role === 'bot') return name ? `You are ${name}, a bot in sand.` : 'You are a bot in sand.'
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
