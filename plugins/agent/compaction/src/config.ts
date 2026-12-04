import { z } from 'zod'
import { idleShare, type IdleShares } from './contract'

const idleDefaults: IdleShares = { bot: 0.25, thread: 0.5 }

export const config = z.object({
  ratio: z.number().gt(0).max(1).default(0.9),
  reserve: z.number().int().min(0).default(20_000),
  background: z.number().int().min(0).default(30_000),
  keep: z.number().int().positive().default(20_000),
  max_context: z.number().int().positive().optional(),
  idle: z.object({ bot: idleShare(z).default(idleDefaults.bot), thread: idleShare(z).default(idleDefaults.thread) }).default(idleDefaults),
  instructions: z.string().optional(),
})

export type CompactionConfig = z.output<typeof config>
