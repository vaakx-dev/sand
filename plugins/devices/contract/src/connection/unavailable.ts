import { rejectedInput, unanswered } from '@sand/host-hub/contract'
import { ContractError } from '@sand/util'
import type { ConnectionStatus } from './status'

type Reason = 'disconnected' | 'unsupported'

export interface UnavailablePc {
  pc: string
  name: string
  status: ConnectionStatus
  reason: Reason
}

const messages: Record<Reason, (name: string) => string> = {
  disconnected: name => `${name} isn't connected`,
  unsupported: name =>
    `${name} runs a different sand build that can't do this. Update the older of the two PCs to the newest build (update_install, with pc "${name}" for that PC), then try again`,
}

export class PcUnavailable extends ContractError {
  static override readonly brand = Symbol.for('sand.error.PcUnavailable')
  override readonly name = 'PcUnavailable'

  constructor(readonly unavailable: UnavailablePc) {
    super(messages[unavailable.reason](unavailable.name))
  }
}

export const isPcUnavailable = (error: unknown): error is PcUnavailable => error instanceof PcUnavailable

export const peerError = (error: unknown, pc: Omit<UnavailablePc, 'reason'>) => (unanswered(error) || rejectedInput(error) ? new PcUnavailable({ ...pc, reason: 'unsupported' }) : error)
