import type { Health } from '@sand/memory/contract'

export const toCheck = (health: Health | null | undefined) => (health ? health.stale + health.conflicts : 0)
