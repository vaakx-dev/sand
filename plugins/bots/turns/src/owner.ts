import type { Bots } from '@sand/bots/contract'
import type { OwnerKind } from '@sand/orchestrator/contract'

export const botOwner = (bots: Bots): OwnerKind => ({
  label: bot => bots.get(bot)?.name || undefined,
})
