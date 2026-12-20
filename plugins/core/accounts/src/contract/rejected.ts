import { ContractError } from '@sand/util'

export class RequestRejected extends ContractError {
  static override readonly brand = Symbol.for('sand.error.RequestRejected')
  override name = 'RequestRejected'
}
