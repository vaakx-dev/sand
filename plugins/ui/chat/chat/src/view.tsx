import type { Kit } from '@sand/ui-kit/contract'
import { sig, untrack, useSignal, type Sig } from '@sand/reactive'
import { Rows, When } from '@sand/web-client/web/contract'
import type { BranchLists } from './branches'
import type { Row } from '@sand/transcript/contract'
import { useLayoutEffect, type RefObject } from 'react'

export interface ThreadView {
  id: string
  rows: Sig<Row[]>
  rowEntries: string[]
  visible: Sig<boolean>
  more: Sig<boolean>
  branches: BranchLists
  spacers: { top: number; bottom: number }
  restore?: () => void
}

export type WatchRow = (node: HTMLElement, key: string) => () => void

export const threadView = (id: string, branches: BranchLists): ThreadView => ({
  id,
  rows: sig<Row[]>([]),
  rowEntries: [],
  visible: sig(false),
  more: sig(false),
  branches,
  spacers: { top: 0, bottom: 0 },
})

export function renderRow(row: Sig<Row>) {
  return untrack(() => row.get()).view(row.map(value => value.data))
}

function Column({ kit, view, children }: { kit: Kit; view: ThreadView; children: React.ReactNode }) {
  const visible = useSignal(view.visible)
  return (
    <div className={`${kit.pageColumn} px-3 pt-4 md:px-4`} hidden={!visible}>
      {children}
    </div>
  )
}

function Spacer({ view, side }: { view: ThreadView; side: 'top' | 'bottom' }) {
  const rows = useSignal(view.rows)
  useLayoutEffect(() => {
    if (side !== 'bottom') return
    view.restore?.()
    view.restore = undefined
  }, [view, side, rows])
  return <div className="anchor-none" style={{ height: view.spacers[side] }} />
}

export const threadColumn = (kit: Kit, view: ThreadView, list: RefObject<HTMLDivElement | null>, watch: WatchRow) => (
  <Column kit={kit} view={view}>
    <When source={view.more}>{() => <div className="anchor-none flex h-10 items-center justify-center text-neutral-500">{kit.spinner()}</div>}</When>
    <Spacer view={view} side="top" />
    <div ref={list} className="pb-3">
      <Rows<Row> items={view.rows} identify={row => row.key}>
        {row => <div ref={node => (node ? watch(node, untrack(() => row.get().key)) : undefined)}>{renderRow(row)}</div>}
      </Rows>
    </div>
    <Spacer view={view} side="bottom" />
  </Column>
)
