import type { Actor } from '@sand/host-hub/contract'
import type { Orchestrator, Outgoing } from '@sand/orchestrator/contract'
import { messagePriority, messageProblem, seeProblem, threadProblem } from './access'
import type { Bots } from './contract'

export const createReach = (service: Bots, starterOf: Orchestrator['starterOf']) => {
  const workerOf = (thread: string) => service.acting({ owner: 'thread', id: thread }) ?? service.acting(starterOf(thread))

  const outgoing = (message: Outgoing, from: Actor, to: string): Outgoing | undefined => {
    const sender = service.acting(from)
    if (message.kind === 'refused' || !sender) return undefined
    const target = service.get(to)
    const reason = target ? messageProblem(sender, target) : threadProblem(sender, workerOf(to))
    if (reason) return { kind: 'refused', reason }
    return target && { ...message, priority: messagePriority(sender, target) }
  }

  const refusal = (from: Actor, to: string) => {
    const sender = service.acting(from)
    const target = service.get(to)
    return target ? seeProblem(sender, target) : threadProblem(sender, workerOf(to))
  }

  return { outgoing, refusal }
}
