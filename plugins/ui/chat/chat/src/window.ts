const INITIAL_ROWS = 2
const JUMP_ROWS = 16
const STEP = 4
const MIN_ROWS = 40
const PREFETCH_SCREENS = 3
const FETCH_WITHIN = 30

interface Bounds {
  start: number
  end: number
}

interface Viewport {
  above: number
  below: number
  height: number
}

class HistoryWindow {
  private heights = new Map<string, number>()
  private keys: string[] = []
  private start = 0
  private end = 0

  get hasOlder() {
    return this.start > 0
  }

  get nearStart() {
    return this.start < FETCH_WITHIN
  }

  get atEnd() {
    return this.end === this.keys.length
  }

  measure(entries: string[], height: (index: number) => number | undefined) {
    for (let index = 0; index < entries.length;) {
      const key = entries[index]!
      let total = 0
      let measured = true
      do {
        const size = height(index++)
        if (size === undefined) measured = false
        else total += size
      } while (entries[index] === key)
      if (measured) this.heights.set(key, total)
    }
  }

  private height(start: number, end: number) {
    let total = 0
    for (let index = start; index < end; index++) total += this.heights.get(this.keys[index]!) ?? 0
    return total
  }

  get spacers() {
    return { top: this.height(0, this.start), bottom: this.height(this.end, this.keys.length) }
  }

  around(key: string): Bounds | undefined {
    const index = this.keys.indexOf(key)
    if (index < 0) return
    return { start: Math.max(0, index - STEP), end: Math.min(this.keys.length, index + STEP + 1) }
  }

  shift({ above, below, height }: Viewport): Bounds | undefined {
    const margin = height * PREFETCH_SCREENS
    let { start, end } = this
    if (start && above < margin) {
      while (start && above < margin) {
        const size = this.heights.get(this.keys[start - 1]!)
        if (size === undefined) break
        above += size
        start--
      }
      if (above < margin) start = Math.max(0, start - STEP)
    }
    if (!this.atEnd && below < margin) {
      while (end < this.keys.length && below < margin) {
        const size = this.heights.get(this.keys[end]!)
        if (size === undefined) break
        below += size
        end++
      }
      if (below < margin) end = Math.min(this.keys.length, end + STEP)
    }
    const keep = margin + height
    while (end - start > MIN_ROWS && end <= this.end) {
      const size = this.heights.get(this.keys[end - 1]!)
      if (size === undefined || below - size < keep) break
      below -= size
      end--
    }
    while (end - start > MIN_ROWS && start >= this.start) {
      const size = this.heights.get(this.keys[start]!)
      if (size === undefined || above - size < keep) break
      above -= size
      start++
    }
    if (start !== this.start || end !== this.end) return { start, end }
  }

  slice<T extends { key: string }>(items: T[], move?: Bounds | 'latest'): T[] {
    const target = move === 'latest' ? undefined : move
    const first = this.keys[target?.start ?? this.start]
    const last = this.keys[(target?.end ?? this.end) - 1]
    const tail = target ? target.end === this.keys.length : this.atEnd
    this.keys = items.map(item => item.key)
    const start = first ? this.keys.indexOf(first) : -1
    const end = !tail && last ? this.keys.indexOf(last) + 1 : items.length
    this.start = start < 0 ? Math.max(0, items.length - INITIAL_ROWS) : start
    const available = end > this.start ? end : items.length
    this.end = available
    if (move === 'latest') {
      this.start = Math.max(0, items.length - JUMP_ROWS)
      this.end = items.length
    }
    return items.slice(this.start, this.end)
  }
}

export { HistoryWindow, type Bounds }
