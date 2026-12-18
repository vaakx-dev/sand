import type { Kit } from '@sand/ui-kit/contract'
import type { Item, OpenStates, Place, Row, Rows } from '@sand/transcript/contract'
import { Watch } from '@sand/web-client/web/contract'
import type { Shown, ShownItem, TurnHead } from './fold'
import type { ShownWait } from '../wait'
import { turnRow, waitingRow } from './header'

export interface TurnContext {
  kit: Kit
  rows: Rows
  states: OpenStates
  wait?: ShownWait
  repaint(): void
}

const PLACES: Record<string, Place> = {
  '00': { railed: false, last: false },
  '01': { railed: false, last: true },
  '10': { railed: true, last: false },
  '11': { railed: true, last: true },
}

const placed = (inner: Row, place: Place): Row<{ inner: unknown; place: Place }> => ({
  key: inner.key,
  data: { inner: inner.data, place },
  view: data => (
    <Watch source={() => (data.get().place.railed ? 'flow-root border-l border-neutral-800 pl-3' : '')}>
      {look => (
        <div className={look}>
          {inner.view(
            data.map(value => value.inner),
            data.map(value => value.place),
          )}
        </div>
      )}
    </Watch>
  ),
})

const placeOf = ({ rail, last }: ShownItem): Place => PLACES[`${rail ? 1 : 0}${last ? 1 : 0}`]!

export const shownRows = (entry: Shown, context: TurnContext): Row[] => {
  if (entry.kind === 'turn') return [entry.phase === 'waiting' && context.wait ? waitingRow(entry, context, context.wait) : turnRow(entry, context)]
  return context.rows.item(entry.item).map(inner => placed(inner, placeOf(entry)))
}

interface CachedTurnRow {
  head: TurnHead
  waitKey: string | undefined
  row: Row
}

interface CachedItemRows {
  item: Item
  place: Place
  rows: Row[]
}

interface CachedPlacedRow {
  inner: unknown
  place: Place
  row: Row
}

export interface DrawnRow {
  row: Row
  entry: string
}

const sameTurnHead = (a: TurnHead, b: TurnHead) =>
  a === b ||
  (a.key === b.key &&
    a.phase === b.phase &&
    a.start === b.start &&
    a.end === b.end &&
    a.summary === b.summary &&
    a.stepStarted === b.stepStarted &&
    a.thought?.key === b.thought?.key &&
    a.thought?.body === b.thought?.body)

export class RowCache {
  private turns = new Map<string, CachedTurnRow>()
  private items = new Map<string, CachedItemRows>()
  private placedRows = new Map<string, CachedPlacedRow>()

  resolve(entries: Shown[], context: TurnContext): DrawnRow[] {
    const nextTurns = new Map<string, CachedTurnRow>()
    const nextItems = new Map<string, CachedItemRows>()
    const nextPlaced = new Map<string, CachedPlacedRow>()
    const drawn: DrawnRow[] = []

    for (const entry of entries) {
      if (entry.kind === 'turn') {
        const waitKey = entry.phase === 'waiting' ? context.wait?.key : undefined
        const prev = this.turns.get(entry.key)
        const row =
          prev && sameTurnHead(prev.head, entry) && prev.waitKey === waitKey
            ? prev.row
            : entry.phase === 'waiting' && context.wait
              ? waitingRow(entry, context, context.wait)
              : turnRow(entry, context)
        nextTurns.set(entry.key, { head: entry, waitKey, row })
        drawn.push({ row, entry: entry.key })
        continue
      }

      const place = placeOf(entry)
      const prev = this.items.get(entry.key)
      let rows: Row[]
      if (prev && prev.item === entry.item && prev.place === place) {
        rows = prev.rows
        for (const row of rows) {
          const prevPlaced = this.placedRows.get(row.key)
          if (prevPlaced) nextPlaced.set(row.key, prevPlaced)
        }
      } else {
        rows = context.rows.item(entry.item).map(inner => {
          const prevPlaced = this.placedRows.get(inner.key)
          const row = prevPlaced && prevPlaced.inner === inner.data && prevPlaced.place === place ? prevPlaced.row : placed(inner, place)
          nextPlaced.set(inner.key, { inner: inner.data, place, row })
          return row
        })
      }
      nextItems.set(entry.key, { item: entry.item, place, rows })
      for (const row of rows) drawn.push({ row, entry: entry.key })
    }

    this.turns = nextTurns
    this.items = nextItems
    this.placedRows = nextPlaced
    return drawn
  }

  invalidateTurn(key: string) {
    this.turns.delete(key)
  }

  reset() {
    this.turns.clear()
    this.items.clear()
    this.placedRows.clear()
  }
}
