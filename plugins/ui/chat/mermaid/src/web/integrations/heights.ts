const HEIGHTS_KEY = 'sand:mermaid:heights'

const readHeights = (): Map<string, number> => {
  try {
    const raw = globalThis.sessionStorage?.getItem(HEIGHTS_KEY)
    if (!raw) return new Map()
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return new Map()
    const map = new Map<string, number>()
    for (const entry of parsed) {
      if (Array.isArray(entry) && typeof entry[0] === 'string' && typeof entry[1] === 'number' && Number.isFinite(entry[1])) {
        map.set(entry[0], entry[1])
      }
    }
    return map
  } catch {
    return new Map()
  }
}

const saveHeights = (heights: Map<string, number>) => {
  try {
    globalThis.sessionStorage?.setItem(HEIGHTS_KEY, JSON.stringify([...heights.entries()]))
  } catch {}
}

export { readHeights, saveHeights }
