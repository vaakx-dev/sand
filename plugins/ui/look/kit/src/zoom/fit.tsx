import { derive, read, sig } from '@sand/reactive'
import { useLayoutEffect, useRef } from 'react'
import { iconButton, quietButton } from '../buttons/button'
import { icon } from '../icons/lucide'
import { withProps, content, type Child, type Props, type Value } from '../live'
import type { Surface } from '../surface'
import { ZoomControl } from './control'

interface Size {
  width: number
  height: number
}

interface FitZoomOptions {
  readableLevel?: number
}

const STAGE_MARGIN = 24

const fitZoom = (size: Value<Size>, { readableLevel = 0 }: FitZoomOptions = {}) => {
  const room = sig<Size>({ width: 0, height: 0 })
  const fitted = derive(() => {
    const { width, height } = room.get()
    const content = read(size)
    return width ? Math.min((width - 2 * STAGE_MARGIN) / content.width, (height - 2 * STAGE_MARGIN) / content.height) : 1
  })
  const control = new ZoomControl({ fitted, start: derive(() => Math.max(fitted.get(), readableLevel)) })
  return { size, room, control }
}

type FitZoom = ReturnType<typeof fitZoom>
function ZoomStage({ zoom, props, children }: { zoom: FitZoom; props: Props<HTMLDivElement>; children: Child[] }) {
  const ref = useRef<HTMLDivElement>(null)
  const { size, room, control } = zoom
  useLayoutEffect(() => {
    const node = ref.current!
    const observer = new ResizeObserver(() => room.set({ width: node.clientWidth, height: node.clientHeight }))
    observer.observe(node)
    const stop = control.show({ node, content: node.firstElementChild as HTMLElement, wheel: 'scrolls', moveBy: ({ x, y }) => node.scrollBy(-x, -y) })
    return () => {
      observer.disconnect()
      stop()
    }
  }, [room, control])
  return (
    <div ref={ref} className="flex min-h-0 flex-1 overflow-auto">
      {withProps(props, ['m-auto shrink-0'], attrs => (
        <div {...attrs} style={{ ...read(size), zoom: control.level.get() }}>
          {content(children)}
        </div>
      ))}
    </div>
  )
}
const zoomStage = (zoom: FitZoom, props: Props<HTMLDivElement>, ...children: Child[]) => (
  <ZoomStage zoom={zoom} props={props}>
    {children}
  </ZoomStage>
)
export { fitZoom, zoomStage }

export const zoomControls = (zoom: ZoomControl, { surface }: { surface?: Surface } = {}) => (
  <div className="flex items-center">
    {iconButton({ title: 'Zoom out', 'aria-label': 'Zoom out', surface, disabled: () => !zoom.canZoomOut.get(), onClick: zoom.zoomOut }, icon('zoom-out'))}
    {quietButton({ title: 'Fit to screen', class: 'min-w-12 tabular-nums', surface, onClick: zoom.fit }, zoom.label)}
    {iconButton({ title: 'Zoom in', 'aria-label': 'Zoom in', surface, onClick: zoom.zoomIn }, icon('zoom-in'))}
  </div>
)
