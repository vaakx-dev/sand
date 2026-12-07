import type { TicketRefusal } from '@sand/devices-contract'

export class AccessRefused extends Error {
  override readonly name = 'AccessRefused'

  constructor(readonly refusal: TicketRefusal) {
    super(`refused access (${refusal.reason})`)
  }
}
