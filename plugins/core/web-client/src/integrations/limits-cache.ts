import type { Limits } from '@sand/accounts/contract'

const STORAGE_KEY = 'sand.web.limits'

const validLimits = (value: unknown): value is Limits =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Limits).source === 'string' &&
  Array.isArray((value as Limits).windows) &&
  (value as Limits).windows.length > 0 &&
  typeof (value as Limits).updated === 'number'

export const readLimitsCache = (): Limits[] => {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter(validLimits) : []
  } catch {
    return []
  }
}

export const writeLimitsCache = (list: Limits[]) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list))
  } catch {}
}
