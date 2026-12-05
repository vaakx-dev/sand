import type { ConversationRef } from '@sand/engine/contract'
import type { Orchestrator } from '@sand/orchestrator/contract'
import type { Tool } from '@sand/tools/contract'
import { z } from 'zod'
import type { Decision } from './contract'
import { ruleFor } from './decide'
import type { Scopes } from './scope'
import type { Service } from './service'
import type { Stores } from './store'
import { toolGroup } from './tool'

export interface LeadDeps {
  stores: Stores
  scopes: Scopes
  service: Service
  orchestrator(): Orchestrator | undefined
}

const input = z.object({
  question: z.string().min(1).describe("The question id from your Team Lead's notice"),
  answer: z.enum(['allow', 'deny']).describe('allow runs that one call; deny refuses it'),
})

const BEYOND = "That call is beyond your own permissions, so you can't allow it: deny it, or ask the user to let you run it first."

const same = (a: ConversationRef, b: ConversationRef) => a.owner === b.owner && a.id === b.id

const askerOf = ({ owner, conversation }: Decision): ConversationRef => ({ owner, id: conversation })

export const leadTool = ({ stores, scopes, service, orchestrator }: LeadDeps): Tool<typeof input> => {
  const leads = (conversation: ConversationRef) => orchestrator()?.hasChildren(conversation) ?? false

  const waiting = (id: string, lead: ConversationRef) => {
    const decision = stores.decisions.get(id)
    if (decision?.outcome !== 'waiting') throw new Error(`No question ${id} is waiting`)
    const asker = scopes(askerOf(decision)).lead
    if (!asker || !same(asker, lead)) throw new Error("Only a Team Lead's own Project Lead answers its questions")
    return decision
  }

  const within = (decision: Decision, lead: ConversationRef) => {
    const { mode, chain } = scopes(lead)
    if (mode === 'off') return true
    return !decision.once && ruleFor(stores.rules.list(), { chain, tool: decision.tool })?.verdict === 'allow'
  }

  return {
    name: 'permission_answer',
    group: toolGroup.name,
    always: ['bot', 'project'],
    description: "Answer a Team Lead's permission question. You can allow only what you could run yourself without asking.",
    input,
    act: ({ answer }) => ({ effect: 'read', summary: answer === 'allow' ? "Allow a Team Lead's call" : "Deny a Team Lead's call" }),
    active: leads,
    run({ question, answer }, { conversation }) {
      const decision = waiting(question, conversation)
      if (answer === 'allow' && !within(decision, conversation)) throw new Error(BEYOND)
      service.answerAsLead(decision.id, answer === 'allow' ? 'once' : 'deny')
      return `${answer === 'allow' ? 'Allowed' : 'Denied'} ${decision.tool} for ${decision.title}.`
    },
  }
}
