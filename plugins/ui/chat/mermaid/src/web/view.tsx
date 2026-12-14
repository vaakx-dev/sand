import { reactView, slot, Watch, When } from '@sand/web-client/web/contract'
import type { SheetSpec } from '@sand/ui-shell/contract'
import type { Theme } from '@sand/ui-theme/contract'
import type { Choice, Kit } from '@sand/ui-kit/contract'
import { collectScope, disposeAll, onceNearView, derive, effect, keys, sig } from '@sand/reactive'
import type { Diagrams } from './diagrams'
import { type Drawn, placeDiagram } from './integrations/mermaid'

type Showing = 'diagram' | 'source'

type Face = Drawn | { kind: 'waiting' } | { kind: 'source' }

type Picture = Extract<Drawn, { kind: 'drawn' }>

interface Parts {
  kit: Kit
  diagrams: Diagrams
  fullScreen(sheet: SheetSpec): void
}

interface FaceActions {
  retry(): void
  expand(): void
}

const WAITING: Face = { kind: 'waiting' }

const SOURCE: Face = { kind: 'source' }

const READABLE_TEXT_PX = 12

let shown = 0

const CHOICES: Choice<Showing>[] = [
  { value: 'diagram', label: 'Diagram' },
  { value: 'source', label: 'Source' },
]

const sourceBlock = (kit: Kit, source: string) => kit.codeBlock({ class: 'whitespace-pre' }, source)

const readableScale = ({ textPx }: Picture) => READABLE_TEXT_PX / textPx

const fittedDiagram = (picture: Picture, expand: () => void, rememberHeight: (px: number) => void) => {
  const diagram = placeDiagram(picture.svg)
  rememberHeight(diagram.size.height)
  const narrowestPx = diagram.size.width * Math.min(1, readableScale(picture))
  return (
    <div className="overflow-x-auto" onClick={expand}>
      <div className="cursor-zoom-in" style={{ minWidth: `${narrowestPx}px` }}>
        {slot(diagram.node)}
      </div>
    </div>
  )
}

const fullScreenDiagram = (kit: Kit, title: string, picture: Picture): SheetSpec => {
  const diagram = placeDiagram(picture.svg)
  const zoom = kit.fitZoom(diagram.size, { readableLevel: readableScale(picture) })
  return {
    label: `Full screen ${title}`,
    look: 'viewer',
    title,
    onKeyDown: keys(zoom.control.shortcuts),
    head: () => kit.zoomControls(zoom.control),
    body: () => kit.zoomStage(zoom, {}, diagram.node),
  }
}

const faceView = (kit: Kit, diagrams: Diagrams, source: string, face: Face, { retry, expand }: FaceActions) => {
  switch (face.kind) {
    case 'source':
      return sourceBlock(kit, source)
    case 'waiting': {
      const height = diagrams.heightOf(source)
      return (
        <div
          className={['flex items-center justify-center rounded-lg bg-neutral-950', !height && 'h-24'].filter(Boolean).join(' ')}
          {...(height && { style: { height: `${height}px` } })}
        >
          {slot(kit.spinner())}
        </div>
      )
    }
    case 'drawn':
      return fittedDiagram(face, expand, px => diagrams.rememberHeight(source, px))
    case 'failed':
      return (
        <div className="flex flex-col gap-1">
          {slot(sourceBlock(kit, source))}
          {slot(kit.errorText(face.error))}
        </div>
      )
    case 'unloaded':
      return (
        <div className="flex flex-col items-start gap-2">
          {slot(kit.errorText(face.error))}
          {slot(kit.secondaryAction({ size: 'sm', onClick: retry }, 'Try again'))}
          {slot(sourceBlock(kit, source))}
        </div>
      )
  }
}

const diagramView = ({ kit, diagrams, fullScreen }: Parts, source: string, title: string) =>
  kit.ownedByNode(() => {
    const showing = sig<Showing>('diagram')
    const near = sig(false)
    const drawing = sig<Face>(diagrams.cached(source) ?? WAITING)
    const draw = (theme: Theme) =>
      void diagrams.draw(source, theme).then(drawn => {
        if (diagrams.theme.get() === theme) drawing.set(drawn)
      })
    const retry = () => {
      drawing.set(WAITING)
      draw(diagrams.theme.get())
    }
    const expand = () => {
      const face = drawing.get()
      if (face.kind === 'drawn') fullScreen(fullScreenDiagram(kit, title, face))
    }
    effect(() => {
      if (near.get()) draw(diagrams.theme.get())
    })
    const face = derive(() => (showing.get() === 'source' ? SOURCE : drawing.get()))
    const observe = (element: HTMLDivElement | null) => {
      if (!element) return
      const { scope } = collectScope(() => onceNearView(element, () => near.set(true)))
      return () => disposeAll(scope)
    }
    const readable = () => drawing.get().kind === 'drawn' || drawing.get().kind === 'waiting'
    const expandable = () => face.get().kind === 'drawn'
    return reactView(
      <div className="flex min-w-0 flex-col gap-1" data-diagram={String(++shown)} ref={observe}>
        <Watch source={face}>{value => faceView(kit, diagrams, source, value, { retry, expand })}</Watch>
        <div className="flex items-center gap-1">
          <When source={readable}>
            {() =>
              kit.segmented(
                CHOICES,
                () => showing.get(),
                choice => showing.set(choice),
                { label: 'Show as' },
              )
            }
          </When>
          {slot(kit.copyButton({ text: () => source }))}
          <When source={expandable}>{() => kit.iconButton({ title: 'Open full screen', 'aria-label': 'Open full screen', onClick: expand }, kit.icon('expand'))}</When>
        </div>
      </div>,
    )
  })

export { diagramView }
