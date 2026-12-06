import { request, schema, type, wireEvent } from '@sand/host-hub/contract'
import type { z } from 'zod'

type PlanReplacement = z.infer<ReturnType<typeof planReplacement>>
type PlanChange = z.infer<ReturnType<typeof whole>> | z.infer<ReturnType<typeof targeted>>

const planLimit = 20_000

const one = schema(z => z.object({ agent: z.string().optional() }))

const planReplacement = schema(z =>
  z.object({
    old_string: z.string().min(1).describe('Exact text in the plan to replace, matching once'),
    new_string: z.string().describe('Replacement text; empty removes it'),
  }),
)

const whole = schema(z => one(z).extend({ text: z.string() }).strict())
const targeted = schema(z => one(z).extend({ edits: z.array(planReplacement(z)).min(1) }).strict())

const planChangeWire = wireEvent<[agent: string, text: string]>('agentPlan.change')
const planRead = request('agentPlan.read', { input: one, output: type<string>(), callers: 'any' })
const planEdit = request('agentPlan.edit', { input: z => z.union([whole(z), targeted(z)]), output: type<void>(), callers: 'any' })

export { planChangeWire, planEdit, planLimit, planRead, planReplacement, type PlanChange, type PlanReplacement }
