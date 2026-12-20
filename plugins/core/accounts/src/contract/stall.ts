import { ContractError } from '@sand/util'

export class StreamStalled extends ContractError {
  static override readonly brand = Symbol.for('sand.error.StreamStalled')
  override name = 'StreamStalled'
}
