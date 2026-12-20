import { ContractError } from '@sand/util'
import type { ProviderCapabilities } from './llm'

export class ThreadLost extends ContractError {
  static override readonly brand = Symbol.for('sand.error.ThreadLost')
  override name = 'ThreadLost'
}

export const statelessCaps = (reconfigure: ProviderCapabilities['reconfigure'] = [], cacheTtlMs = 0): ProviderCapabilities => ({
  native: false,
  resume: false,
  inject: false,
  reconfigure,
  processScope: 'thread',
  cacheTtlMs,
})
