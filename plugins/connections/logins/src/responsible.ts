import type { Bots } from '@sand/bots/contract'
import type { Session, Sessions } from '@sand/chats/contract'
import type { ConversationRef } from '@sand/engine/contract'
import type { Orchestrator } from '@sand/orchestrator/contract'

export interface Responsible {
  bot?: string
  lead?: string
  threads: string[]
}

export interface Finders {
  sessions(): Sessions | undefined
  orchestrator(): Orchestrator | undefined
  bots(): Bots | undefined
}

export const responsibleFor =
  ({ sessions, orchestrator, bots }: Finders) =>
  (conversation: ConversationRef): Responsible => {
    const parentOf = (session: Session | undefined): ConversationRef | undefined => {
      const parent = session?.kind === 'agent' && session.parent ? sessions()?.open(session.parent) : undefined
      return parent && { owner: parent.owner, id: parent.id }
    }

    const threads: string[] = []
    let at: ConversationRef | undefined = conversation
    while (at?.owner === 'thread' && !threads.includes(at.id)) {
      threads.push(at.id)
      at = parentOf(sessions()?.open(at.id)) ?? orchestrator()?.starterOf(at.id)
    }
    if (at?.owner !== 'bot') return { threads }
    const lead = bots()?.get(at.id)?.parent
    return { bot: at.id, ...(lead && { lead }), threads }
  }
