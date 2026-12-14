import type { Attempt } from '@sand/devices-contract'
import { trace } from '../diagnostics'

const kept = 50

const repeats = (a: Attempt, b: Attempt) => a.route.key === b.route.key && a.result === b.result && a.error === b.error

export const attemptLog = () => {
  let attempts: Attempt[] = []
  return {
    add(attempt: Attempt) {
      trace({ event: 'route', route: attempt.route.kind, result: attempt.result, ms: attempt.ms })
      attempts = [...attempts.filter(known => !repeats(known, attempt)), attempt].slice(-kept)
    },
    list: (): Attempt[] => attempts,
  }
}
