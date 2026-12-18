import { composer } from '@sand/composer/contract'
import { pcsChange } from '@sand/devices-contract'
import { panel } from '@sand/panel/contract'
import { itemNode, itemSpot, type ItemSpot, type OpenStates, type Place, type ShownChat } from '@sand/transcript/contract'
import { shell } from '@sand/ui-shell/contract'
import { errorMessage, joinDisposers } from '@sand/util'
import { modelsChange, outboxChange, threadChange, threadsChange, type Thread } from '@sand/web-client/contract'
import { collectScope, derive, disposeAll, effect, listen, onRaf, onTimeout, sig, untrack } from '@sand/reactive'
import { Watch } from '@sand/web-client/web/contract'
import { createRef } from 'react'
import { flushSync } from 'react-dom'
import { branchLists } from './branches'
import type { ChatContext } from './context'
import { itemCache, sameKey } from './cache'
import { branchSwitch } from './rows/branches'
import { outboxForThread, pendingRows } from './rows/pending'
import { replyActions } from './rows/reply'
import { rewriteActions } from './rows/rewrite'
import { subagentRows, subagentSummary } from './rows/subagents'
import { slotHost } from './slot'
import { slimCount, slimIdsFor } from './slim'
import { shownWait } from './wait'
import { waitLines, type ChatLook } from './contract'
import { emptyState, failed } from './states'
import { StreamTracker } from './live/stream'
import { TurnFolder, unfolding, type FoldOptions, type Unfold } from './turns/fold'
import { RowCache, type TurnContext } from './turns/rows'
import { threadColumn, threadView, type ThreadView } from './view'
import { HistoryWindow, type Bounds } from './window'

interface Located {
  spot: ItemSpot
  unfold: Unfold
}

const screensAtEnd = 1.5
const DESKTOP_STREAM_INTERVAL_MS = 50
const MOBILE_STREAM_INTERVAL_MS = 66

const streamIntervalMs = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(hover: none)').matches
    ? MOBILE_STREAM_INTERVAL_MS
    : DESKTOP_STREAM_INTERVAL_MS

const blank = (ctx: ChatContext, thread: Thread) =>
  !thread.entries.size && !(thread.loaded && thread.live.length) && !thread.pending.length && !outboxForThread(ctx, thread).length

export const chatController = (ctx: ChatContext, id: string) => {
  const { kit, transcriptParts: parts } = ctx
  const { contextMenu, followEnd, jumpButton, keepAnchor, topEdge } = kit
  const cache = itemCache(parts)
  const folder = new TurnFolder()
  const rowCache = new RowCache()
  const stream = new StreamTracker()
  const baseStates = parts.openStates()
  const loadSlimFor = (key: string) => {
    const slimIds = slimIdsFor(loadPath(), key)
    if (slimIds.length) void ctx.threads.loadEntries(id, slimIds)
  }
  const states: OpenStates = {
    get(key) {
      const state = baseStates.get(key)
      return {
        open: state.open,
        toggle() {
          const next = !untrack(() => state.open.get())
          state.open.set(next)
          if (next) loadSlimFor(key)
        },
      }
    },
  }
  const slot = slotHost()
  const menu = contextMenu()
  const view = threadView(
    id,
    branchLists(() => ctx.threads.forks(id)),
  )
  const history = new HistoryWindow()
  const edge = topEdge(() => updateWindow())
  const showing = () => untrack(() => view.visible.get())

  const anchored = (change: () => void) => {
    keepAnchor(scroller, list.current!, () => flushSync(change))
    follow.moved()
  }

  const onScroll = () => {
    if (!showing()) return
    if (follow.scrolled()) edge.pump()
  }
  const fade = createRef<HTMLDivElement>()
  const scrollRef = createRef<HTMLDivElement>()
  const list = createRef<HTMLDivElement>()
  const jumpControl = sig<React.ReactNode>(undefined)
  let root: HTMLDivElement
  let scroller: HTMLDivElement
  let follow: ReturnType<typeof followEnd>
  let active: ChatLook | undefined
  let ready = false
  let preparing = false
  const mount = (node: HTMLDivElement | null) => {
    if (!node) return
    root = node
    scroller = scrollRef.current!
    const { scope } = collectScope(() => {
      follow = followEnd(scroller, list.current!)
      follow.watch(fade.current!)
      edge.watch(scroller)
      jumpControl.set(jumpButton(follow.away, jumpToEnd))
    })
    ready = true
    if (active) show(active)
    else if (preparing) render()
    return () => {
      ready = false
      hide()
      disposeAll(scope)
    }
  }

  const hideThread = () => {
    view.visible.set(false)
    follow.away.set(false)
  }

  const showSlot = (key: string, build: () => React.ReactElement) => {
    hideThread()
    slot.show(key, build)
  }

  const jump = (from: Element, text: string) => parts.quoteJump(list.current!, from, text)

  const shownThread = () => {
    const thread = ctx.threads.get(id)
    return thread && showing() ? thread : undefined
  }

  const repaint = () => {
    const thread = shownThread()
    if (thread) paint(thread, view)
  }

  const loadPath = () => ctx.threads.path(id)

  const itemsOf = (thread: Thread) => cache.items(thread, loadPath)

  const foldOptions = (thread: Thread): FoldOptions => ({
    older: ctx.threads.older(thread.id),
    running: thread.turn,
    waiting: thread.waiting !== undefined,
    streaming: thread.live.length > 0,
    started: thread.started,
    nested: cache.nested(thread, loadPath),
    open: key => untrack(() => states.get(key).open.get()),
  })

  let lastCwd: string | undefined
  let cachedRows: ReturnType<typeof parts.rows> | undefined

  const rowsFor = (thread: Thread) => {
    if (cachedRows && lastCwd === thread.info.cwd) return cachedRows
    lastCwd = thread.info.cwd
    rowCache.reset()
    cachedRows = parts.rows({
      conversation: thread.id,
      cwd: thread.info.cwd,
      menu,
      states,
      jump,
      reply: text => replyActions(ctx, text),
      rewrite: (entry, text) => rewriteActions(ctx, thread.id, entry, text),
      branchSwitch: entry => branchSwitch(ctx, view, entry),
    })
    return cachedRows
  }

  const openAgents = () => {
    const found = ctx.get(panel)
    if (found) found.show('agents')
    else ctx.get(shell)?.showAside('panel', true)
  }

  const paint = (thread: Thread, view: ThreadView, bounds?: Bounds | 'latest') => {
    const rows = rowsFor(thread)
    const context: TurnContext = { kit, rows, states, repaint, wait: shownWait(ctx.get(waitLines), thread) }
    const folded = folder.fold(itemsOf(thread), foldOptions(thread))
    stream.record(thread.info.head, thread.live, folded)
    const drawn = rowCache.resolve(history.slice(folded, bounds), context)
    view.rowEntries = drawn.map(({ entry }) => entry)
    view.spacers = history.spacers
    view.more = ctx.threads.older(thread.id)
    view.branches.follow(thread)
    view.rows.set([
      ...drawn.map(({ row }) => row),
      ...subagentRows(kit, ctx.threads, thread, openAgents),
      ...pendingRows(
        ctx,
        thread,
        rows,
        untrack(() => ctx.get(composer)?.sending()),
      ),
    ])
  }

  const intrinsic = new Map<string, number>()
  const watchRow = (node: HTMLElement, key: string) => {
    const height = intrinsic.get(key)
    const content = node.querySelector<HTMLElement>('.chat-row')
    if (content && height) content.style.containIntrinsicBlockSize = `auto ${height}px`
    return follow.watch(node)
  }

  const measure = (list: HTMLElement) => {
    const rows = list.children
    const displayed = untrack(() => view.rows.get())
    let top = list.getBoundingClientRect().top
    history.measure(view.rowEntries, index => {
      const content = rows[index]!.querySelector('.chat-row')
      if (content) intrinsic.set(displayed[index]!.key, content.getBoundingClientRect().height)
      const bottom = rows[index + 1]?.getBoundingClientRect().top ?? rows[index]!.getBoundingClientRect().bottom
      const height = bottom - top
      top = bottom
      return height
    })
  }

  const jumpToEnd = () => {
    const thread = shownThread()
    if (thread && !history.atEnd) flushSync(() => paint(thread, view, 'latest'))
    follow.toEnd()
  }

  let watchingSelection = false
  const selectionChanged = () => {
    if (!watchingSelection) return
    watchingSelection = false
    edge.pump()
  }

  const updateWindow = () => {
    const thread = shownThread()
    const rows = list.current
    if (!thread || !rows || view.restore) return
    const height = scroller.clientHeight
    if (!height) return
    const pinned = follow.pinned()
    if (pinned && history.atEnd && scroller.scrollHeight >= screensAtEnd * height) return
    const viewport = scroller.getBoundingClientRect()
    const box = rows.getBoundingClientRect()
    const above = viewport.top - box.top
    const below = box.bottom - viewport.bottom
    const needsPage = pinned ? !history.hasOlder && scroller.scrollHeight <= height : history.nearStart
    if (needsPage && ctx.threads.older(id)) void ctx.threads.page(id)
    const bounds = pinned && !history.atEnd ? 'latest' : history.shift({ above, below, height })
    if (!bounds) return
    const selection = document.getSelection()
    if (selection && !selection.isCollapsed && rows.contains(selection.anchorNode)) {
      watchingSelection = true
      return
    }
    measure(rows)
    view.restore = follow.hold()
    paint(thread, view, bounds)
    edge.pump()
  }

  const located = (entry: string, block?: number): Located | undefined => {
    const thread = ctx.threads.get(id)
    const found = ctx.threads.path(id).find(loaded => loaded.id === entry)
    if (!thread || !found) return undefined
    const items = itemsOf(thread)
    const spot = itemSpot(items, found, block)
    return spot && { spot, unfold: unfolding(items, spot.item.key, foldOptions(thread)) }
  }

  const loadedSpot = async (entry: string, block?: number) => {
    for (let size = -1; ;) {
      const found = located(entry, block)
      if (found && found.unfold.kind !== 'hidden') return found
      const loaded = ctx.threads.path(id).length
      if (loaded === size || !ctx.threads.older(id)) return undefined
      size = loaded
      await ctx.threads.page(id)
    }
  }

  const unfold = ({ spot, unfold }: Located) => {
    const keys = unfold.kind === 'turn' ? [unfold.key, ...spot.folds] : spot.folds
    for (const key of keys) {
      states.get(key).open.set(true)
      loadSlimFor(key)
    }
  }

  const drawItem = (thread: Thread, key: string) =>
    anchored(() => {
      paint(thread, view)
      if (view.rowEntries.includes(key)) return
      paint(thread, view, history.around(key))
    })

  const revealEntry = async (entry: string, block?: number) => {
    const found = await loadedSpot(entry, block)
    const thread = shownThread()
    if (!found || !thread) return undefined
    follow.intend()
    unfold(found)
    const drawn = itemNode(list.current!, found.spot.key)
    if (found.unfold.kind === 'shown' && drawn) return drawn
    drawItem(thread, found.spot.item.key)
    return itemNode(list.current!, found.spot.key)
  }

  const shownChat = (): ShownChat => ({
    conversation: id,
    frame: root,
    scroller,
    loaded: () => ctx.threads.path(id),
    older: async () => {
      await ctx.threads.page(id)
      return ctx.threads.older(id)
    },
    reveal: revealEntry,
  })

  let lastPaint = 0
  let queued: { kind: 'raf' | 'timer'; stop(): void } | undefined
  let look: ChatLook = {}
  let lastSnapshot: unknown[] | undefined
  let lastPartsVersion = untrack(() => parts.version.get())

  const sendingKey = (found = ctx.get(composer)) =>
    (found?.sending() ?? [])
      .filter(message => message.conversation === id)
      .map(message => `${message.id}:${message.failed}`)
      .join()

  const outboxKey = (thread: Thread) =>
    outboxForThread(ctx, thread)
      .map(item => `${item.id}:${item.error ?? ''}`)
      .join()

  const toolLogLines = (logs: Map<string, string[]>) => {
    if (!logs.size) return 0
    let total = 0
    for (const lines of logs.values()) total += lines.length
    return total
  }

  const snapshotOf = (thread: Thread | undefined): unknown[] => {
    if (!thread) return [undefined]
    const subagents = subagentSummary(ctx.threads, thread)
    return [
      thread,
      thread.loaded,
      thread.failed,
      thread.turn,
      thread.waiting,
      thread.started,
      thread.entries,
      thread.entries.size,
      slimCount(thread.entries),
      thread.pending.length,
      thread.info.head,
      thread.info.cwd,
      thread.live.length,
      thread.tools.running.size,
      thread.tools.results.size,
      toolLogLines(thread.tools.logs),
      thread.context?.compacting ?? false,
      ctx.threads.older(id),
      subagents?.running ?? 0,
      subagents?.waiting ?? 0,
      subagents?.name ?? '',
      subagents?.descendants ?? 0,
      untrack(() => sendingKey()),
      outboxKey(thread),
    ]
  }

  let fullRenderPending = false

  const unqueue = () => {
    queued?.stop()
    queued = undefined
    edge.cancel()
  }

  const applyStreamPatch = (thread: Thread): 'patched' | 'noop' | 'full' => {
    const patch = stream.plan(thread.info.head, thread.live, key => untrack(() => states.get(key).open.get()))
    if (patch.kind === 'full') return 'full'
    if (patch.kind === 'noop') return 'noop'
    const rowSignal = view.rowSignals.get(patch.rowKey)
    if (!rowSignal) return 'full'
    const current = untrack(() => rowSignal.get())
    if (patch.kind === 'text') {
      const placed = current.data as { inner: unknown; place: Place }
      rowSignal.set({ ...current, data: { inner: patch.item, place: placed.place } })
      return 'patched'
    }
    rowCache.invalidateTurn(patch.rowKey)
    rowSignal.set({ ...current, data: patch.head })
    return 'patched'
  }

  const render = (): void => {
    const allowFastPatch = !fullRenderPending
    fullRenderPending = false
    unqueue()
    const thread = ctx.threads.get(id)
    const nextSnapshot = snapshotOf(thread)
    const sameStructure = lastSnapshot !== undefined && sameKey(lastSnapshot, nextSnapshot)
    lastPaint = performance.now()
    lastSnapshot = nextSnapshot
    const problem = thread?.failed
    if (problem && !thread.loaded && !thread.entries.size) {
      stream.reset()
      return showSlot(`failed:${problem}`, () => failed(kit, problem, () => void ctx.threads.load(id)))
    }
    const empty = thread?.loaded && !thread.turn && blank(ctx, thread) && look.empty
    if (empty) {
      stream.reset()
      return showSlot('empty', () => emptyState(kit, empty()))
    }
    if (!thread || blank(ctx, thread)) {
      stream.reset()
      hideThread()
      return slot.clear()
    }
    const wasShowing = showing()
    const tail = !wasShowing || follow.pinned()
    const reset = tail && (!history.atEnd || history.full)
    if (allowFastPatch && wasShowing && sameStructure && !reset && history.atEnd && thread.live.length) {
      const result = applyStreamPatch(thread)
      if (result === 'noop') return
      if (result === 'patched') {
        if (tail) follow.scheduleEnd()
        if (ctx.threads.older(id)) edge.pump()
        return
      }
    }
    slot.clear()
    view.visible.set(true)
    try {
      if (tail && history.full && list.current) measure(list.current)
      if (!tail) view.restore ??= follow.hold()
      paint(thread, view, reset ? 'latest' : undefined)
    } catch (error) {
      console.error(`Failed to render thread ${id}`, error)
      const message = errorMessage(error)
      stream.reset()
      return showSlot(`render:${message}`, () => failed(kit, message, () => render()))
    }
    if (tail) follow.scheduleEnd()
    edge.pump()
  }

  const scheduleRender = (full = true) => {
    if (full) fullRenderPending = true
    if (queued?.kind === 'raf') return
    queued?.stop()
    queued = { kind: 'raf', stop: collectScope(() => onRaf(render)).value }
  }

  const renderFull = () => {
    fullRenderPending = true
    render()
  }

  const onThreadChange = (changed: string) => {
    if (changed !== id) return
    if (!showing()) return renderFull()
    if (queued?.kind === 'raf') return
    const thread = ctx.threads.get(id)
    const remaining = streamIntervalMs() - (performance.now() - lastPaint)
    const structural = !thread?.live.length || !lastSnapshot || !sameKey(lastSnapshot, snapshotOf(thread))
    if (structural) return scheduleRender(true)
    if (remaining <= 0) return scheduleRender(false)
    queued ??= {
      kind: 'timer',
      stop: collectScope(() =>
        onTimeout(() => {
          queued = undefined
          scheduleRender(false)
        }, remaining),
      ).value,
    }
  }

  const onThreadsChange = () => {
    const next = snapshotOf(ctx.threads.get(id))
    if (lastSnapshot && sameKey(lastSnapshot, next)) return
    scheduleRender()
  }

  const refresh = () => {
    const thread = ctx.threads.get(id)
    if (!thread || !thread.entries.size) return
    cache.reset()
    folder.reset()
    rowCache.reset()
    stream.reset()
    if (showing()) scheduleRender()
  }

  const onModelsChange = () => {
    if (!loadPath().some(entry => entry.type === 'settings')) return
    refresh()
  }

  let stop: (() => void) | undefined

  const show = (shown: ChatLook) => {
    look = shown
    if (stop) return
    follow.resume()
    stop = joinDisposers(
      ctx.threads.watch(id),
      listen(document, 'selectionchange', selectionChanged),
      ctx.on(threadChange, onThreadChange),
      ctx.on(threadsChange, onThreadsChange),
      ctx.on(outboxChange, renderFull),
      ctx.on(pcsChange, () => scheduleRender(true)),
      ctx.on(modelsChange, onModelsChange),
      ctx.watch(composer, found => {
        const sending = derive(() => sendingKey(found))
        let lastSending = untrack(() => sending.get())
        return effect(() => {
          const next = sending.get()
          if (next === lastSending) return
          lastSending = next
          untrack(renderFull)
        })
      }),
      effect(() => {
        const version = parts.version.get()
        if (version === lastPartsVersion) return
        lastPartsVersion = version
        untrack(refresh)
      }),
      effect(() => {
        const thread = view.visible.get() && untrack(shownThread)
        return thread ? ctx.shownChats.add(shownChat()) : undefined
      }),
    )
    const unchanged = showing() && lastSnapshot && sameKey(lastSnapshot, snapshotOf(ctx.threads.get(id)))
    if (unchanged && history.atEnd) {
      edge.pump()
      return
    }
    renderFull()
  }

  const hide = () => {
    view.restore = undefined
    follow.pause()
    stop?.()
    stop = undefined
    unqueue()
  }

  const content = (
    <div ref={mount} className="relative flex min-h-0 flex-1 flex-col">
      <div ref={scrollRef} data-part="transcript" className="relative z-0 min-h-0 flex-1 overflow-auto overscroll-contain" onScroll={onScroll}>
        {kit.topFade()}
        {slot.node}
        {threadColumn(kit, view, list, watchRow)}
        {kit.dockFade(fade)}
      </div>
      <Watch source={jumpControl}>{control => control}</Watch>
      {menu.view()}
    </div>
  )
  return {
    content,
    activate(options: ChatLook) {
      active = options
      if (ready) show(options)
      return () => {
        active = undefined
        if (ready) hide()
      }
    },
    prepare() {
      preparing = true
      if (ready) renderFull()
    },
  }
}

export type ChatView = ReturnType<typeof chatController>
