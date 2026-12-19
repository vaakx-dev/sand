import { keyOf, type UsageBucket } from '@sand/usage/contract'
import type { PageRange } from './prefs'

export const rangeLabel = (range: PageRange) => ({ '24h': '24h', '7d': '7d', '30d': '30d', '90d': '90d' } as const)[range]

export const periodKeys = (since: number, until: number, bucket: UsageBucket) => {
  const keys: string[] = []
  const date = new Date(since)
  if (bucket === 'day') date.setHours(0, 0, 0, 0)
  else date.setMinutes(0, 0, 0)
  while (date.getTime() <= until) {
    keys.push(keyOf(date, bucket))
    if (bucket === 'day') date.setDate(date.getDate() + 1)
    else date.setHours(date.getHours() + 1)
  }
  return keys
}
