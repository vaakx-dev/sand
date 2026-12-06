import type { ProviderCapabilities } from './llm'

export const statelessCaps = (reconfigure: ProviderCapabilities['reconfigure'] = [], cacheTtlMs = 0): ProviderCapabilities => ({
  native: false,
  resume: false,
  inject: false,
  reconfigure,
  processScope: 'thread',
  cacheTtlMs,
})
