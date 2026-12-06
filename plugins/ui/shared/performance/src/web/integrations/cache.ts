import type { PcReport } from '../../contract'

const CACHE_KEY = 'sand:performance:v1'

const readCachedReports = (): Record<string, PcReport> => {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, PcReport>) : {}
  } catch {
    return {}
  }
}

const saveCachedReports = (reports: Record<string, PcReport>) => {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(reports))
  } catch {
    return
  }
}

export { readCachedReports, saveCachedReports }
