import { When, slot, reactView } from '@sand/web-client/web/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { listen, sig, type Sig } from '@sand/reactive'
import { hasFiles } from './contract'

export interface Catch {
  attachable(): boolean
  add(files: Iterable<File>): void
}

const placed = (rect: DOMRect) => ({ left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` })

const overlay = ({ icon }: Kit, rect: DOMRect | undefined) =>
  reactView(
    <div className={['pointer-events-none fixed z-30 p-2', rect ? '' : 'inset-0'].filter(Boolean).join(' ')} style={rect && placed(rect)}>
      <div className="flex h-full w-full flex-col items-center justify-center gap-2 rounded-xl bg-neutral-900/90 text-sm text-neutral-100 animate-fade">
        <span className="inline-flex text-neutral-400">{slot(icon('paperclip', 'lg'))}</span>
        Drop files to attach
      </div>
    </div>,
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
export const drops = (kit: Kit, target: Catch, area: () => Element | null | undefined) => {
  const dropping = sig(false)
  return reactView(<When source={dropping}>{() => overlay(kit, area()?.getBoundingClientRect())}</When>, {
    when: () => dropping.get(),
    connect: () => trackDrops(dropping, target, area),
  })
}
