import type { Filter, Kind, Watch } from '@sand/watches/contract'
import { z } from 'zod'
import type { BotWatch, WatchOptions } from '../contract'

export const owner = 'bots'

const content = z.object({ instructions: z.string(), job: z.string().optional(), fresh: z.boolean().optional() })

export const contentOf = (watch: Watch) => content.parse(watch.data)

export const filterOf = ({ include, exclude }: WatchOptions): Filter | undefined =>
  include || exclude ? { ...(include && { include }), ...(exclude && { exclude }) } : undefined

export const botWatchOf = (watch: Watch, kinds: Kind[]): BotWatch => {
  const { id, subject, label, kind, target, filter, pace, info, created, changed, error } = watch
  return {
    id,
    bot: subject,
    label,
    kind,
    kindLabel: kinds.find(found => found.name === kind)?.label ?? kind,
    target,
    ...contentOf(watch),
    ...(filter && { filter }),
    ...(pace && { pace }),
    ...(info && { info }),
    created,
    ...(changed !== undefined && { changed }),
    ...(error && { error }),
  }
}
