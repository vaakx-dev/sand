import type { Range, Report } from '../../contract'

export interface CachedReport {
  report: Report
  range?: Range
}

const CACHE_KEY = 'sand:performance:v2'

const readCachedReports = (): Record<string, CachedReport> => {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, CachedReport>) : {}
  } catch {
    return {}
  }
}

const saveCachedReports = (reports: Record<string, CachedReport>) => {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(reports))
  } catch {
    return
  }
}

export { readCachedReports, saveCachedReports }
