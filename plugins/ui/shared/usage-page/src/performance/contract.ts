import { request, type, wireEvent } from '@sand/host-hub/contract'
import { type ChatUse, type PcPerformance, type Range, ranges, type Use } from '@sand/processes/contract'

export { ranges, type Bar, type Bars, type Range, type TreeUse, type Use } from '@sand/processes/contract'

export type ChatPlace = { kind: 'bot' } | { kind: 'thread'; cwd: string; project: string | null; quick: boolean }

export interface ChatRow extends ChatUse {
  title: string
  place: ChatPlace
}

export type PcReport = Omit<PcPerformance, 'chats'> & { chats: ChatRow[] }

export interface Columns {
  end: number
  cpu: number[]
  mem: number[]
}

export type Series = Record<Range, Columns>
export type Snapshot = Omit<PcReport, 'bars'>
export type CompactReport = Snapshot & { series: Series }
export type Report = PcReport | CompactReport
export type PackedColumns = [end: number, samples: string]
export type WatchReply = PcReport | (Snapshot & { series: Record<Range, PackedColumns> })

export interface Metrics extends Partial<Use> {
  trees?: Record<number, Partial<Use>>
}

export interface ChatsChange {
  changed?: ChatRow[]
  gone?: string[]
  metrics?: Record<string, Metrics>
}

export type PcChange = Partial<Omit<PcReport, 'chats'>> & {
  chats?: ChatsChange
  series?: Partial<Series>
  sandMetrics?: Metrics
}

export const performanceWatch = request('performance.watch', { input: z => z.object({ range: z.enum(ranges) }), output: type<PcReport>() })

export const watchRequest = request(performanceWatch.id, {
  input: z => z.object({ range: z.enum(ranges), compact: z.boolean().optional() }),
  output: type<WatchReply>(),
})

export const performanceUnwatch = request('performance.unwatch', { input: z => z.object({}), output: type<void>() })

export const performanceChange = wireEvent<PcChange>('performance.change')
