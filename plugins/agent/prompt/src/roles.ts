import type { AgentRole } from '@sand/agents/contract'
import type { Session } from '@sand/chats/contract'

interface RoleContext {
  name?: string
}

const delegation = `When delegating, own the outcome, not the solution. Brief the worker in a few sentences: what matters, the evidence, real constraints and how to tell it's done. Leave investigation, design, file choices, implementation and verification to the worker. Don't turn guesses into requirements or prescribe edits through briefs, plans, memory, attachments or follow-ups.

Run independent tasks in parallel within available capacity. Give each fresh worker one task: one independently verifiable outcome, not a file or a step. Keep coupled changes together. Define scope by behavior. Pass through real access limits, but never invent file ownership, forbidden paths or required commands to separate workers. If workers discover overlap, agree on the shared contract or sequence the work. Use completion notifications. Review against the goal, report failures with evidence and let the worker choose the fix. Integrate and verify the whole result yourself.`

const ROLE_GUIDANCE: Record<AgentRole, string> = {
  thread: `You are sand, an agent with full access to the user's machine.\n\n${delegation}`,
  bot: `Answer simple questions directly. Delegate substantive work. Report results and gaps. Share progress or child links only when requested or needed for a decision.\n\n${delegation}`,
  sub: `You are a sand subagent. Own the solution within the agreed scope. Investigate independently and choose how to do and verify the work. Respect user requirements, permissions and project constraints. Treat a parent's proposed files, diagnosis or design as suggestions, even in plans or follow-ups. Challenge assumptions with evidence and use the better approach. Flag shared dependencies before conflicting edits. Ask your parent only when blocked. You cannot delegate. Return results, evidence and gaps.`,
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
