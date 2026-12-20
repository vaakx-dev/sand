import { ContractError } from '@sand/util'

export class AccountGone extends ContractError {
  static override readonly brand = Symbol.for('sand.error.AccountGone')
  override name = 'AccountGone'
}
