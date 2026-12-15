const INITIAL_ROWS = 2
const STEP = 4
const RETAIN = 8
const LIMIT = 40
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

  get full() {
    return this.end - this.start >= LIMIT
  }

  get hasOlder() {
    return this.start > 0
  }

  get nearStart() {
    return this.start < FETCH_WITHIN
  }

  get atEnd() {
    return this.end === this.keys.length
  }

  measure(entries: string[], height: (index: number) => number) {
    for (let index = 0; index < entries.length; index++) {
      const key = entries[index]!
      const previous = entries[index - 1] === key ? this.heights.get(key)! : 0
      this.heights.set(key, previous + height(index))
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
    if (this.full && above + below <= 0) return
    const margin = this.full ? Math.min(height * PREFETCH_SCREENS, (above + below) / 3) : height * PREFETCH_SCREENS
    if (this.start && above < margin && (this.atEnd || above <= below)) {
      let start = this.start
      while (start && above < 0) {
        const height = this.heights.get(this.keys[start - 1]!)
        if (height === undefined) break
        above += height
        start--
      }
      start = Math.max(0, start - STEP)
      return { start, end: Math.min(this.end, start + LIMIT) }
    }
    if (!this.atEnd && below < margin) {
      let end = this.end
      while (end < this.keys.length && below < 0) {
        const height = this.heights.get(this.keys[end]!)
        if (height === undefined) break
        below += height
        end++
      }
      end = Math.min(this.keys.length, end + STEP)
      return { start: Math.max(this.start, end - LIMIT), end }
    }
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
    this.end = Math.min(available, this.start + LIMIT)
    if (move === 'latest') {
      this.start = Math.max(0, items.length - RETAIN)
      this.end = items.length
    }
    return items.slice(this.start, this.end)
  }
}

export { HistoryWindow, type Bounds }
