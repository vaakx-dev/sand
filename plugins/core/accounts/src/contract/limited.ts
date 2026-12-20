import { ContractError } from '@sand/util'

export class UsageLimited extends ContractError {
  static override readonly brand = Symbol.for('sand.error.UsageLimited')
  override name = 'UsageLimited'

  constructor(
    message: string,
    readonly resetsAt?: number,
  ) {
    super(message)
  }
}
