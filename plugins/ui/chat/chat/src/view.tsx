import type { Kit } from '@sand/ui-kit/contract'
import { sig, untrack, useSignal, type Sig } from '@sand/reactive'
import { Rows, slot, When } from '@sand/web-client/web/contract'
import type { BranchLists } from './branches'
import type { Row } from '@sand/transcript/contract'
import type { RefObject } from 'react'

export interface ThreadView {
  id: string
  rows: Sig<Row[]>
  rowEntries: string[]
  visible: Sig<boolean>
  more: Sig<boolean>
  branches: BranchLists
  first: string | undefined
  above: number
  size: number
}

export type WatchRow = (node: Element) => () => void

export const threadView = (id: string, branches: BranchLists): ThreadView => ({
  id,
  rows: sig<Row[]>([]),
  rowEntries: [],
  visible: sig(false),
  more: sig(false),
  branches,
  first: undefined,
  above: 0,
  size: 0,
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

export const threadColumn = (kit: Kit, view: ThreadView, list: RefObject<HTMLDivElement | null>, watch: WatchRow) => (
  <Column kit={kit} view={view}>
    <When source={view.more}>{() => <div className="anchor-none flex h-10 items-center justify-center text-neutral-500">{slot(kit.spinner())}</div>}</When>
    <div ref={list} className="pb-3">
      <Rows<Row> items={view.rows} identify={row => row.key}>
        {row => <div ref={node => (node ? watch(node) : undefined)}>{slot(renderRow(row))}</div>}
      </Rows>
    </div>
  </Column>
)
