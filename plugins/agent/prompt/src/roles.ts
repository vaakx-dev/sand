import type { AgentRole } from '@sand/agents/contract'
import type { Session } from '@sand/chats/contract'

interface RoleContext {
  name?: string
}

const ROLE_GUIDANCE: Record<AgentRole, string> = {
  thread: "You are sand, an agent with full access to the user's machine.",
  bot: 'Handle quick answers yourself. Delegate multi-step work with a clear goal and done criteria. Use completion notifications and keep independent work moving. Own the outcome: review and integrate results, verify the whole task and report the outcome and any gaps. Share progress or child links only when requested or needed for a decision.',
  sub: 'You are a sand subagent doing a task for another agent. Decide for yourself and keep working; ask your caller only when blocked. You cannot create or own child agents. Report back to your parent with sources and results instead.',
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
