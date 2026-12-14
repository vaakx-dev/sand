import type { Composer } from '@sand/composer/contract'
import { collectScope, disposeAll, resizeObserver, sig, type Sig } from '@sand/reactive'
import { place, type Route, shell } from '@sand/ui-shell/contract'
import { threadChange, threadRouteKind, type Thread } from '@sand/web-client/contract'
import { Rows, Watch } from '@sand/web-client/web/contract'
import { useLayoutEffect, useRef } from 'react'
import { claims } from './claims'
import type { ChatContext } from './context'
import type { ChatLook } from './contract'
import { chatController } from './controller'
import { keptViews } from './kept'
import { sendingRows } from './rows/pending'
import { claimRoute } from './route/select'
import { renderRow } from './view'

const heldFromDevice = (thread: Thread) => Boolean(thread.cached) && !thread.loaded && thread.entries.size > 0

type Parts = { ctx: ChatContext; composer: Sig<Composer | undefined> }

function DraftSending({ ctx, draft, composer }: Parts & { draft: string }) {
  const { kit, transcriptParts: parts } = ctx
  const scroller = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const rows = parts.rows({ conversation: draft, menu: kit.contextMenu(), states: parts.openStates(), jump: () => {} })
  const follow = useRef<ReturnType<typeof kit.followEnd>>(null)
  useLayoutEffect(() => {
    const { scope } = collectScope(() => {
      const end = kit.followEnd(scroller.current!, list.current!)
      end.watch(list.current!)
      follow.current = end
    })
    return () => disposeAll(scope)
  }, [kit])
  return (
    <Watch source={() => composer.get()?.sending()}>
      {pending => {
        const shown = sendingRows(ctx, draft, rows, pending)
        return (
          <div
            ref={scroller}
            className={`${kit.pageColumn} min-h-0 flex-1 overflow-auto px-3 pt-4 md:px-4`}
            hidden={!shown.length}
            onScroll={() => follow.current?.scrolled()}
          >
            <div ref={list}>
              <Rows items={{ get: () => shown }} identify={row => row.key}>
                {renderRow}
              </Rows>
            </div>
          </div>
        )
      }}
    </Watch>
  )
}

export const threadScreens = (ctx: ChatContext, composer: Sig<Composer | undefined>) => {
  const claim = claims()
  const chats = keptViews(id => chatController(ctx, id))
  place(ctx, 'overlay', () => <chats.Host />)
  ctx.effect(() => chats.clear)
  ctx.on(threadChange, id => {
    const thread = ctx.threads.get(id)
    if (thread && heldFromDevice(thread)) chats.prepare(id)
  })

  const screen = (route: Route, overlay: boolean, content: React.ReactElement) => {
    const dock = <Watch source={composer}>{found => found?.view()}</Watch>
    const height = sig(0)
    const measure = (target: HTMLDivElement | null) => {
      if (!target) return
      const observer = resizeObserver(target, ([entry]) => {
        if (!entry) return
        height.set(Math.ceil(entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height))
      })
      return () => observer.disconnect()
    }
    const activate = (node: HTMLDivElement | null) =>
      node
        ? claim(node, () => {
            const found = ctx.get(shell)
            if (found) claimRoute(ctx, found, route)
          })
        : undefined
    const composerView = overlay ? (
      <div ref={measure} className={`${ctx.kit.layer.sticky} pointer-events-none absolute inset-x-0 bottom-0`}>
        {dock}
      </div>
    ) : (
      dock
    )
    return (
      <Watch key={route.id} source={height}>
        {pixels => {
          const style: React.CSSProperties & { '--dock-h': string } = { '--dock-h': `${pixels}px` }
          return (
            <div ref={activate} style={overlay ? style : undefined} className={`flex min-h-0 flex-1 flex-col ${overlay ? 'relative' : 'justify-center'}`}>
              {content}
              {composerView}
            </div>
          )
        }}
      </Watch>
    )
  }

  const thread = (id: string, look: ChatLook = {}) => {
    if (!ctx.threads.get(id)?.loaded) void ctx.threads.load(id)
    return screen({ kind: threadRouteKind, id }, true, chats.view(id, look))
  }

  return {
    thread,
    draft: (route: Route) => screen(route, false, <DraftSending ctx={ctx} composer={composer} draft={route.id ?? ''} />),
  }
}

export type ThreadScreens = ReturnType<typeof threadScreens>
