import { sand, type Theme } from '@sand/ui-theme/contract'
import { sig } from '@sand/reactive'
import { drawDiagram, type Drawn } from './integrations/mermaid'
import { readHeights, saveHeights } from './integrations/heights'

const KEPT = 64
const MIN_HEIGHT = 48
const MAX_HEIGHT = 1200

const hashSource = (source: string) => {
  let hash = 0x811c9dc5
  for (let index = 0; index < source.length; index++) {
    hash ^= source.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(36)
}

class Diagrams {
  readonly theme = sig<Theme>(sand)
  private readonly drawn = new WeakMap<Theme, Map<string, Drawn>>()
  private readonly heights = readHeights()
  private queue: Promise<unknown> = Promise.resolve()

  paint(theme: Theme | undefined) {
    this.theme.set(theme ?? sand)
  }

  cached(source: string, theme = this.theme.get()) {
    return this.drawn.get(theme)?.get(source)
  }

  heightOf(source: string) {
    return this.heights.get(hashSource(source))
  }

  rememberHeight(source: string, px: number) {
    if (!Number.isFinite(px) || px <= 0) return
    const clamped = Math.round(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, px)))
    const key = hashSource(source)
    if (this.heights.get(key) === clamped) return
    this.heights.delete(key)
    this.heights.set(key, clamped)
    for (const old of this.heights.keys()) {
      if (this.heights.size <= KEPT) break
      this.heights.delete(old)
    }
    saveHeights(this.heights)
  }

  draw(source: string, theme: Theme): Promise<Drawn> {
    const cached = this.cached(source, theme)
    if (cached) return Promise.resolve(cached)
    const drawing = this.queue.then(() => this.cached(source, theme) ?? drawDiagram(theme, source))
    this.queue = drawing.finally(() => new Promise<void>(resolve => setTimeout(resolve, 0)))
    return drawing.then(drawn => this.remember(theme, source, drawn))
  }

  private remember(theme: Theme, source: string, drawn: Drawn) {
    if (drawn.kind === 'unloaded') return drawn
    const kept = this.drawn.get(theme) ?? new Map<string, Drawn>()
    this.drawn.set(theme, kept)
    kept.delete(source)
    kept.set(source, drawn)
    for (const old of kept.keys()) {
      if (kept.size <= KEPT) break
      kept.delete(old)
    }
    return drawn
  }
}

export { Diagrams }
