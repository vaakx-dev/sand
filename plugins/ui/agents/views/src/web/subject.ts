import type { AgentSummary } from '@sand/agents/contract'
import type { Subject } from '@sand/ui-shell/contract'
import type { Parts } from './parts'

function botSubject(parts: Parts) {
  return (agent: AgentSummary): Subject => {
    const chat = parts.chat(agent.id)
    return {
      session: agent.id,
      device: chat?.device ?? parts.ctx.threads.device(),
      cwd: chat?.info.cwd ?? agent.cwd,
    }
  }
}

export { botSubject }
