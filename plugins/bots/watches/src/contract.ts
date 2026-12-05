import { request, schema, type, wireEvent } from '@sand/host-hub/contract'
import type { z } from 'zod'

export interface BotWatch {
  id: string
  bot: string
  label: string
  kind: string
  kindLabel: string
  target: string
  instructions: string
  job?: string
  info?: Record<string, string>
  created: number
  changed?: number
  error?: string
}

export interface BotWatchKind {
  kind: string
  label: string
  description: string
  input: z.core.JSONSchema.BaseSchema
}

const callers = 'any'
const bot = schema(z => z.string().optional())

export const botWatchesChangeWire = wireEvent<[bot: string, watches: BotWatch[]]>('bot.watches.change')

export const botWatchList = request('bot.watch.list', { input: z => z.object({ bot: bot(z) }), output: type<BotWatch[]>(), callers })
export const botWatchCreate = request('bot.watch.create', {
  input: z => z.object({
    bot: bot(z),
    label: z.string().trim().min(1).max(60),
    instructions: z.string().trim().min(1),
    job: z.string().optional(),
    kind: z.string().min(1),
    input: z.record(z.string(), z.unknown()),
  }),
  output: type<BotWatch>(),
  callers,
})
export const botWatchRemove = request('bot.watch.remove', { input: z => z.object({ watch: z.string() }), output: type<boolean>(), callers })
export const botWatchKinds = request('bot.watch.kinds', { input: z => z.object({}), output: type<BotWatchKind[]>(), callers })
