import type { Kit } from '@sand/ui-kit/contract'
import { scoped, sig, untrack, useSignal, type Sig } from '@sand/reactive'
import { Rows } from '@sand/web-client/web/contract'
import type { BranchLists } from './branches'
import type { Row } from '@sand/transcript/contract'
import { useLayoutEffect, type RefObject } from 'react'

export interface ThreadView {
  id: string
  rows: Sig<Row[]>
  rowSignals: Map<string, Sig<Row>>
  rowEntries: string[]
  visible: Sig<boolean>
  more: boolean
  branches: BranchLists
  spacers: { top: number; bottom: number }
  restore?: () => void
}

export type WatchRow = (node: HTMLElement) => () => void

export const threadView = (id: string, branches: BranchLists): ThreadView => ({
  id,
  rows: sig<Row[]>([]),
  rowSignals: new Map(),
  rowEntries: [],
  visible: sig(false),
  more: false,
  branches,
  spacers: { top: 0, bottom: 0 },
})

export function renderRow(row: Sig<Row>) {
  return untrack(() => row.get()).view(row.map(value => value.data))
}

function Column({ kit, view, children }: { kit: Kit; view: ThreadView; children: React.ReactNode }) {
  const visible = useSignal(view.visible)
  const rows = useSignal(view.rows)
  useLayoutEffect(() => {
    view.restore?.()
    view.restore = undefined
  }, [view, rows])
  return (
    <div className={`${kit.pageColumn} px-3 pt-4 md:px-4`} hidden={!visible}>
      <style href="sand-transcript-rows" precedence="chat">{'[data-part="transcript"] .chat-row { content-visibility: visible }'}</style>
      {view.more && <div className="anchor-none flex h-10 items-center justify-center text-neutral-500">{kit.spinner()}</div>}
      <div className="anchor-none" style={{ height: view.spacers.top }} />
      {children}
      <div className="anchor-none" style={{ height: view.spacers.bottom }} />
    </div>
  )
}

export const threadColumn = (kit: Kit, view: ThreadView, list: RefObject<HTMLDivElement | null>, watch: WatchRow) => (
  <Column kit={kit} view={view}>
    <div ref={list} className="pb-3">
      <Rows<Row> items={view.rows} identify={row => row.key}>
        {row => {
          const key = untrack(() => row.get().key)
          view.rowSignals.set(key, row)
          scoped(() => {
            if (view.rowSignals.get(key) === row) view.rowSignals.delete(key)
          })
          return <div className="flow-root" ref={node => (node ? watch(node) : undefined)}>{renderRow(row)}</div>
        }}
      </Rows>
    </div>
  </Column>
)
