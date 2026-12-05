import { request, schema, type, wireEvent } from '@sand/host-hub/contract'
import type { z } from 'zod'

export const planLimit = 20_000

const one = schema(z => z.object({ bot: z.string().optional() }))

export const planReplacement = schema(z => z.object({
  old_string: z.string().min(1).describe('Exact text in the plan to replace, matching once'),
  new_string: z.string().describe('Replacement text; empty removes it'),
}))

export type PlanReplacement = z.infer<ReturnType<typeof planReplacement>>

const whole = schema(z => one(z).extend({ text: z.string() }).strict())

const targeted = schema(z => one(z).extend({ edits: z.array(planReplacement(z)).min(1) }).strict())

export type PlanChange = z.infer<ReturnType<typeof whole>> | z.infer<ReturnType<typeof targeted>>

export const planChangeWire = wireEvent<[bot: string, text: string]>('botPlan.change')

export const planRead = request('botPlan.read', { input: one, output: type<string>(), callers: 'any' })
export const planEdit = request('botPlan.edit', { input: z => z.union([whole(z), targeted(z)]), output: type<void>(), callers: 'any' })
