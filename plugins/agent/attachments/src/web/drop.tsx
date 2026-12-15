import { useLayoutEffect, useState } from 'react'
import type { Kit } from '@sand/ui-kit/contract'
import { collectScope, disposeAll, listen, sig, useSignal, type Sig } from '@sand/reactive'
import { hasFiles } from './contract'

export interface Catch {
  attachable(): boolean
  add(files: Iterable<File>): void
}

const placed = (rect: DOMRect) => ({ left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` })

const overlay = ({ icon }: Kit, rect: DOMRect | undefined) => (
  <div className={['pointer-events-none fixed z-30 p-2', rect ? '' : 'inset-0'].filter(Boolean).join(' ')} style={rect && placed(rect)}>
    <div className="flex h-full w-full flex-col items-center justify-center gap-2 rounded-lg bg-neutral-900/90 text-sm text-neutral-100 animate-fade">
      <span className="inline-flex text-neutral-400">{icon('paperclip', 'lg')}</span>
      Drop files to attach
    </div>
  </div>
)

export const refuseStrayDrops = () =>
  listen(window, 'dragover', (event: DragEvent) => {
    if (!hasFiles(event) || event.defaultPrevented || !event.dataTransfer) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'none'
  })

const trackDrops = (dropping: Sig<boolean>, { attachable, add }: Catch, area: () => Element | null | undefined) => {
  let depth = 0
  const open = () => attachable() && Boolean(area()?.checkVisibility())
  listen(document, 'paste', (event: ClipboardEvent) => {
    const pasted = [...(event.clipboardData?.files ?? [])]
    if (!pasted.length || !open()) return
    event.preventDefault()
    add(pasted)
  })
  listen(document, 'dragenter', (event: DragEvent) => {
    if (!hasFiles(event) || !open()) return
    depth++
    dropping.set(true)
  })
  listen(document, 'dragleave', (event: DragEvent) => {
    if (!hasFiles(event)) return
    depth = Math.max(0, depth - 1)
    if (!depth) dropping.set(false)
  })
  listen(document, 'dragover', (event: DragEvent) => {
    if (hasFiles(event) && open()) event.preventDefault()
  })
  listen(document, 'drop', (event: DragEvent) => {
    if (!hasFiles(event) || !open()) return
    event.preventDefault()
    depth = 0
    dropping.set(false)
    add(event.dataTransfer?.files ?? [])
  })
}

interface DropProps {
  kit: Kit
  target: Catch
  area(): Element | null | undefined
}

function Drops({ kit, target, area }: DropProps) {
  const [dropping] = useState(() => sig(false))
  useLayoutEffect(() => {
    const { scope } = collectScope(() => trackDrops(dropping, target, area))
    return () => disposeAll(scope)
  }, [dropping, target, area])
  return useSignal(dropping) ? overlay(kit, area()?.getBoundingClientRect()) : null
}

export const drops = (kit: Kit, target: Catch, area: DropProps['area']) => <Drops kit={kit} target={target} area={area} />
