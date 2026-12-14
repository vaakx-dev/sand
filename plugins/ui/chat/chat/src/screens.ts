import type { Composer } from '@sand/composer/contract'
import { type Route, shell } from '@sand/ui-shell/contract'
import { threadChange, threadRouteKind, type Thread } from '@sand/web-client/contract'
import { derive, div, dynamicChild, list, resizeObserver, sig, untrack, type Child, type Sig } from '@vaakx-dev/vrui'
import { claims } from './claims'
import type { ChatContext } from './context'
import { type ChatLook } from './contract'
import { chatController } from './controller'
import { keptViews } from './kept'
import { sendingRows } from './rows/pending'
import { claimRoute } from './route/select'

const heldFromDevice = (thread: Thread) => Boolean(thread.cached) && !thread.loaded && thread.entries.size > 0

const blockHeight = (entry: ResizeObserverEntry) => Math.ceil(entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height)

const trackDockHeight = (target: HTMLElement, height: Sig<number>) => {
  resizeObserver(target, ([entry]) => {
    if (entry) height.set(blockHeight(entry))
  })
}

export const threadScreens = (ctx: ChatContext, composer: Sig<Composer | undefined>) => {
  const claim = claims()
  const chats = keptViews(id => chatController(ctx, id))
  ctx.effect(() => chats.clear)
  ctx.on(threadChange, id => {
    const thread = ctx.threads.get(id)
    if (thread && heldFromDevice(thread)) chats.prepare(id)
  })
  const dock = () => dynamicChild(composer, found => found?.view() ?? null)

  const screen = (route: Route, look: string, overlay: boolean, ...children: Child[]) => {
    const dockHeight = overlay ? sig(0) : undefined
    const dockWrap = overlay ? div({ class: [ctx.kit.layer.sticky, 'pointer-events-none absolute inset-x-0 bottom-0'] }, dock()) : undefined
    const node = div(
      {
        class: [overlay ? 'relative' : '', 'flex min-h-0 flex-1 flex-col', look],
        style: dockHeight && { '--dock-h': () => `${dockHeight.get()}px` },
      },
      ...children,
      dockWrap ?? dock(),
    )
    if (dockWrap && dockHeight) trackDockHeight(dockWrap, dockHeight)
    claim(node, () => {
      const found = ctx.get(shell)
      if (found) claimRoute(ctx, found, route)
    })
    return node
  }

  const draftSending = (draft: string) => {
    const { kit, transcriptParts: parts } = ctx
    const rows = parts.rows({ conversation: draft, menu: kit.contextMenu(), states: parts.openStates(), jump: () => {} })
    const shown = derive(() => sendingRows(ctx, draft, rows, composer.get()?.sending()))
    const rowList = list(
      shown,
      row => row.key,
      row => untrack(() => row.get()).view(row.map(value => value.data)),
    )
    const onScroll = () => follow.scrolled()
    const scroller = div({ class: [kit.pageColumn, 'min-h-0 flex-1 overflow-auto px-3 pt-4 md:px-4'], hidden: () => !shown.get().length, onScroll }, rowList)
    const follow = kit.followEnd(scroller, rowList)
    follow.watch(rowList)
    return scroller
  }

  const thread = (id: string, look: ChatLook = {}) => {
    if (!ctx.threads.get(id)?.loaded) void ctx.threads.load(id)
    return screen({ kind: threadRouteKind, id }, '', true, chats.view(id, look))
  }

  return {
    thread,
    draft: (route: Route) => screen(route, 'justify-center', false, draftSending(route.id ?? '')),
  }
}

export type ThreadScreens = ReturnType<typeof threadScreens>
