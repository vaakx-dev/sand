import { useSignal } from '@sand/reactive'
import { DomNode } from '@sand/ui'
import type { SheetSpec } from '@sand/ui-shell/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { useMemo } from 'react'
import type { Draw } from '../gallery'
import { ViewerTools, viewerTitle } from './head'
import type { ViewerModel } from './model'
import { ViewerStage } from './stage'
import { ViewerStrip } from './strip'

interface GalleryProps {
  kit: Kit
  model: ViewerModel
  draw: Draw
  close(): void
}

function FlipButton({ kit, model, by }: Pick<GalleryProps, 'kit' | 'model'> & { by: -1 | 1 }) {
  const current = useSignal(model.current)
  const title = by < 0 ? 'Previous (←)' : 'Next (→)'
  const icon = useMemo(() => kit.icon(by < 0 ? 'left' : 'right', 16), [kit, by])
  return (
    <div className={`absolute top-1/2 hidden -translate-y-1/2 md:block ${by < 0 ? 'left-3' : 'right-3'}`}>
      <button
        type="button"
        title={title}
        aria-label={title}
        disabled={current + by < 0 || current + by >= model.images.length}
        onClick={() => model.step(by)}
        className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full bg-neutral-800 text-neutral-400 shadow-lg transition-colors hover:bg-neutral-700 hover:text-neutral-100 disabled:pointer-events-none disabled:text-neutral-500"
      >
        <DomNode node={icon} />
      </button>
    </div>
  )
}

function Gallery({ kit, model, draw, close }: GalleryProps) {
  const current = useSignal(model.current)
  const shown = model.images[current]
  return (
    <>
      {shown && <ViewerStage key={current} shown={shown} draw={draw} zoom={model.zoom} flip={model.step} close={close} />}
      {model.images.length > 1 && (
        <>
          <FlipButton kit={kit} model={model} by={-1} />
          <FlipButton kit={kit} model={model} by={1} />
          <ViewerStrip model={model} draw={draw} />
        </>
      )}
    </>
  )
}

export const viewerDialog = (kit: Kit, model: ViewerModel, draw: Draw): SheetSpec => {
  const shortcuts = new Map<string, () => void>([
    ['ArrowLeft', () => model.step(-1)],
    ['ArrowRight', () => model.step(1)],
    ['Home', model.first],
    ['End', model.last],
    ['+', model.zoom.zoomIn],
    ['=', model.zoom.zoomIn],
    ['-', model.zoom.zoomOut],
    ['0', model.zoom.fit],
  ])
  return {
    label: 'Image viewer',
    look: 'viewer',
    onKeyDown(event) {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      const action = shortcuts.get(event.key)
      if (!action) return
      event.preventDefault()
      action()
    },
    title: () => viewerTitle(model.images[model.current.get()]),
    head: () => <ViewerTools kit={kit} model={model} />,
    body: close => <Gallery kit={kit} model={model} draw={draw} close={close} />,
  }
}
