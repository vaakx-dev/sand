import type { Schedule, Schedules } from '@sand/schedules/contract'
import { z } from 'zod'
import type { Resume } from './contract'

const OWNER = 'usage-resume'

const planned = z.object({ id: z.string(), turn: z.string(), resume: z.boolean() })

type Planned = z.infer<typeof planned>

interface Plan extends Planned {
  at: number
}

const plannedOf = (data: unknown): Planned => planned.parse(data)

const planOf = ({ next, data }: Schedule): Plan[] => (next === undefined ? [] : [{ ...plannedOf(data), at: next }])

export const createPlans = (schedules: Schedules) => {
  const scheduled = (id: string) => schedules.list(OWNER, id)
  const drop = (found: Schedule[]) => found.forEach(schedule => schedules.remove(schedule.id))
  const plans = () => schedules.list(OWNER).flatMap(planOf)

  const plan = ({ id, turn, resume, at }: Plan) => {
    drop(scheduled(id))
    schedules.create({ owner: OWNER, subject: id, when: { kind: 'once', at }, data: { id, turn, resume } satisfies Planned })
  }

  return {
    owner: OWNER,
    plannedOf,
    plan,
    of: (id: string) => scheduled(id).flatMap(planOf)[0],
    forget: (id: string) => drop(scheduled(id)),
    cancel: (turn: string) =>
      plans()
        .filter(found => found.turn === turn && found.resume)
        .forEach(found => plan({ ...found, resume: false })),
    waiting: () => plans().filter(found => !found.resume),
    list: (): Resume[] => plans().flatMap(({ turn, at, resume }) => (resume ? [{ turn, at }] : [])),
  }
}
