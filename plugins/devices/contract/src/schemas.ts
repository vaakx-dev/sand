import { schema } from '@sand/host-hub/contract'
import type { z } from 'zod'

export const joinKindSchema = schema(z => z.enum(['pc', 'phone', 'browser']))

export const deviceKindSchema = schema(z => z.enum([...joinKindSchema(z).options, 'agent']))

export const agentAccessSchema = schema(z => z.enum(['read', 'operate']))

export type AgentAccess = z.infer<ReturnType<typeof agentAccessSchema>>

export const pcIcons = ['desktop', 'laptop', 'tower', 'mini', 'server', 'cloud', 'board', 'linux'] as const

export type PcIcon = (typeof pcIcons)[number]

export const pcIconSchema = schema(z => z.enum(pcIcons))

export const removalSchema = schema(z => z.object({ at: z.number(), by: z.string() }))

export const pushTargetSchema = schema(z => z.object({
  endpoint: z.url({ protocol: /^https?$/ }),
  keys: z.object({ p256dh: z.string().min(1), auth: z.string().min(1) }),
}))

const webPushSchema = schema(z => pushTargetSchema(z).extend({ kind: z.literal('web').optional(), pc: z.string().min(1) }))

const appPushSchema = schema(z => z.object({ kind: z.literal('app'), pc: z.string().min(1), token: z.string().min(1) }))

export const devicePushSchema = schema(z => z.union([webPushSchema(z), appPushSchema(z)]))

export const deviceRecordSchema = schema(z => z.object({
  id: z.string().min(1),
  kind: deviceKindSchema(z),
  name: z.string(),
  platform: z.string().optional(),
  icon: pcIconSchema(z).optional(),
  detectedIcon: pcIconSchema(z).optional(),
  keys: z.array(z.object({ publicKey: z.string().min(1), added: z.number(), origin: z.string().optional() })),
  push: devicePushSchema(z).optional(),
  added: z.number(),
  addedBy: z.string(),
  updated: z.number(),
  removed: removalSchema(z).optional(),
  agent: z.object({ access: agentAccessSchema(z), token: z.string().min(1) }).optional(),
}))

export const joinRequestSchema = schema(z => z.object({
  id: z.string().min(1),
  pc: z.string().min(1),
  pcName: z.string(),
  code: z.string(),
  name: z.string(),
  kind: joinKindSchema(z),
  platform: z.string(),
  address: z.string(),
  created: z.number(),
  expires: z.number(),
}))

export const joinOutcomeSchema = schema(z => z.enum(['approved', 'denied', 'expired']))

export const pairSettledSchema = schema(z => z.object({
  id: z.string().min(1),
  pc: z.string().min(1),
  outcome: joinOutcomeSchema(z),
  by: z.string().optional(),
  device: deviceRecordSchema(z).optional(),
}))

export const routePrefsSchema = schema(z => z.object({ order: z.array(z.string()), disabled: z.array(z.string()) }))
