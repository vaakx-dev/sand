import type { Filter, Kind, Watch } from '@sand/watches/contract'
import { z } from 'zod'
import type { ProjectWatch, ProjectWatchOptions } from './contract'

const OWNER = 'project-watches'

const contentSchema = z.object({
  instructions: z.string(),
  job: z.string().optional(),
  fresh: z.boolean().optional(),
})

const contentOf = (watch: Watch) => contentSchema.parse(watch.data)

const filterOf = ({ include, exclude }: ProjectWatchOptions): Filter | undefined =>
  include || exclude ? { ...(include && { include }), ...(exclude && { exclude }) } : undefined

const projectWatchOf = (watch: Watch, kinds: Kind[], paused: boolean): ProjectWatch => {
  const { id, subject, label, kind, target, filter, pace, info, created, changed, error } = watch
  return {
    id,
    agentId: subject,
    label,
    kind,
    kindLabel: kinds.find(found => found.name === kind)?.label ?? kind,
    target,
    ...contentOf(watch),
    paused,
    ...(filter && { filter }),
    ...(pace && { pace }),
    ...(info && { info }),
    created,
    ...(changed !== undefined && { changed }),
    ...(error && { error }),
  }
}

export { contentOf, filterOf, OWNER, projectWatchOf }
