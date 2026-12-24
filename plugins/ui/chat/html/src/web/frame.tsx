import { pcHello } from '@sand/devices-contract'
import { collectScope, disposeAll, onceNearView, sig } from '@sand/reactive'
import { shell, type SheetHandle } from '@sand/ui-shell/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { joinDisposers } from '@sand/util'
import { htmlPage, type HtmlRenderEntry } from '../contract'
import { threads } from '@sand/web-client/contract'
import { Watch, When } from '@sand/web-client/web/contract'
import { rewriteMediaUrls } from '../page/media-url'
import { hostPath } from '../page/protocol'
import type { FrameContext } from './context'
import { expandedPage } from './expand'
import { frameHeight, type FrameHeights } from './heights'
import { sandboxedFrame } from './integrations/frame'
import { connectPage } from './page'

const expandButton = ({ floatButton, icon }: Kit, open: () => void) => (
  <div className="absolute top-2 right-2 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 touch:opacity-100">
    {floatButton({ size: 'sm', title: 'Open full screen', 'aria-label': 'Open full screen', onClick: open }, icon('expand', 'sm'))}
  </div>
)

const resolveFrameUrl = (wire: FrameContext['wire'], path: string, device: string | undefined) => {
  try {
    return wire.url(path, device)
  } catch {
    return path
  }
}

const framedPage = (ctx: FrameContext, thread: string, data: HtmlRenderEntry, resize: (height: number) => void) => {
  const { kit, wire } = ctx
  const status = sig<'loading' | 'failed' | 'ready'>('loading')
  let html: string | undefined
  let loading = false
  const load = async () => {
    if (html !== undefined) return connection.show(html)
    if (loading) return
    loading = true
    try {
      const raw = await wire.call(htmlPage, { session: thread, render: data.id })
      const device = ctx.get(threads)?.get(thread)?.device
      html = rewriteMediaUrls(raw, ({ path }) => resolveFrameUrl(wire, path, device))
      connection.show(html)
      status.set('ready')
    } catch {
      status.set('failed')
    } finally {
      loading = false
    }
  }
  const frame = sandboxedFrame(data.title, () => void load())
  const connection = connectPage(ctx, frame, { resize, swipe: way => ctx.get(shell)?.swipe(way) })
  const retry = () => {
    if (status.get() !== 'failed') return
    status.set('loading')
    frame.src = hostPath
  }
  const attach = (node: HTMLDivElement | null) => (node ? joinDisposers(connection.listen(), ctx.on(pcHello, retry)) : undefined)
  const place = (host: HTMLDivElement | null) => host?.replaceChildren(frame)
  const box = (
    <div className="h-full w-full" ref={attach}>
      <Watch source={() => status.get() === 'failed'}>{failed => <div className={failed ? 'invisible h-full' : 'h-full'} ref={place} />}</Watch>
      <Watch source={status}>
        {state => {
          if (state === 'ready') return null
          if (state === 'loading') return <div className="pointer-events-none absolute inset-0 flex items-center justify-center">{kit.loadingState()}</div>
          return <div className="absolute inset-0 flex items-center justify-center">{kit.errorState({ text: `Couldn't load ${data.title}`, retry })}</div>
        }}
      </Watch>
    </div>
  )
  return { box, html: () => html }
}

export const htmlFrame = (ctx: FrameContext, heights: FrameHeights, thread: string, data: HtmlRenderEntry) => {
  const measured = sig<number | undefined>(undefined)
  const near = sig(false)
  const height = () => frameHeight(data, measured.get(), heights.get(data.id))
  let expanded: SheetHandle | undefined

  const page = framedPage(ctx, thread, data, next => {
    measured.set(next)
    heights.set(data.id, height())
  })

  const close = () => {
    expanded?.close()
    expanded = undefined
  }

  const expand = () => {
    const html = page.html()
    if (html === undefined) return
    close()
    expanded = ctx.get(shell)?.sheet(expandedPage(ctx, data, html, height()))
  }

  const observe = (box: HTMLDivElement | null) => {
    if (!box) return
    const { scope } = collectScope(() => onceNearView(box, () => near.set(true)))
    return () => {
      disposeAll(scope)
      close()
    }
  }
  const content = (
    <When source={near}>
      {() => (
        <>
          {page.box}
          {expandButton(ctx.kit, expand)}
        </>
      )}
    </When>
  )
  return (
    <Watch source={height}>
      {pixels => (
        <div className="group relative mb-3 w-full" style={{ height: pixels }} ref={observe}>
          {content}
        </div>
      )}
    </Watch>
  )
}
