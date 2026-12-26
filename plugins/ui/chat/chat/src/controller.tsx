import { composer } from '@sand/composer/contract'
import { pcsChange } from '@sand/devices-contract'
import { panel } from '@sand/panel/contract'
import { itemNode, itemSpot, type Item, type ItemSpot, type OpenStates, type Place, type ShownChat } from '@sand/transcript/contract'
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
import { slimIdsFor } from './slim'
import { shownWait } from './wait'
import { waitLines, type ChatLook } from './contract'
import { chatState, emptyState, failed } from './states'
import { StreamTracker } from './live/stream'
import { TurnFolder, unfolding, type FoldOptions, type Unfold } from './turns/fold'
import { RowCache, type TurnContext } from './turns/rows'
import { threadColumn, threadView, type ThreadView } from './view'
import { HistoryWindow, type Bounds } from './window'

interface Located {
  spot: ItemSpot
  unfold: Unfold
}

const DESKTOP_STREAM_INTERVAL_MS = 50
const MOBILE_STREAM_INTERVAL_MS = 66

const streamIntervalMs = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(hover: none)').matches
    ? MOBILE_STREAM_INTERVAL_MS
    : DESKTOP_STREAM_INTERVAL_MS

export const chatController = (ctx: ChatContext, id: string) => {
  const { kit, transcriptParts: parts } = ctx
  const { contextMenu, followEnd, jumpButton, keepAnchor, topEdge } = kit
  const cache = itemCache(parts)
  const folder = new TurnFolder()
  const rowCache = new RowCache()
  const stream = new StreamTracker(block => {
    const [group] = parts.items({ items: [], group: undefined, last: 0, head: undefined }, { id, live: [block], running: true })
    return group?.kind === 'tools' ? group.steps[0] : undefined
  })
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
      edge.watch(list.current!, follow.pinned)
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
    const items = itemsOf(thread)
    const options = foldOptions(thread)
    const folded = folder.fold(items, options)
    stream.record(thread.info.head, thread.live, folded, items, options.nested)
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
        cache.requests(thread, loadPath),
        untrack(() => ctx.get(composer)?.sending()),
      ),
    ])
  }

  const watchRow = (node: HTMLElement) => follow.watch(node)

  const measure = (list: HTMLElement) => {
    const rows = list.children
    history.measure(view.rowEntries, index => follow.watch.height(rows[index]!))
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
    const older = history.hasOlder || ctx.threads.older(id)
    if (pinned && history.atEnd && !older) return
    const viewport = scroller.getBoundingClientRect()
    const box = rows.getBoundingClientRect()
    const above = viewport.top - box.top
    if (pinned && history.atEnd && above >= height * 2) return
    const below = box.bottom - viewport.bottom
    const needsPage = pinned ? !history.hasOlder && above < height * 2 : history.nearStart
    if (needsPage && ctx.threads.older(id)) void ctx.threads.page(id)
    measure(rows)
    const bounds = pinned && !history.atEnd ? 'latest' : history.shift({ above, below, height })
    if (!bounds) return
    const selection = document.getSelection()
    if (selection && !selection.isCollapsed && rows.contains(selection.anchorNode)) {
      watchingSelection = true
      return
    }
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
  let lastSnapshot: ReturnType<typeof snapshotOf> | undefined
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

  const related = (thread: Thread): unknown[] => {
    const subagents = subagentSummary(ctx.threads, thread)
    return [
      ctx.threads.older(id),
      subagents?.running ?? 0,
      subagents?.waiting ?? 0,
      subagents?.name ?? '',
      subagents?.descendants ?? 0,
      untrack(() => sendingKey()),
      outboxKey(thread),
    ]
  }

  const snapshotOf = (thread: Thread | undefined) => ({
    thread,
    version: thread?.version,
    blocks: thread?.live.length,
    related: thread ? related(thread) : [],
  })

  const sameStructure = (thread: Thread) =>
    lastSnapshot?.thread === thread && lastSnapshot.version === thread.version && lastSnapshot.blocks === thread.live.length

  const unchanged = (thread: Thread | undefined) =>
    thread && lastSnapshot && sameStructure(thread) && sameKey(lastSnapshot.related, related(thread))

  let fullRenderPending = false

  const unqueue = () => {
    queued?.stop()
    queued = undefined
  }

  const patchItem = (key: string, item: Item) => {
    const signal = view.rowSignals.get(key)
    if (!signal) return false
    const current = untrack(() => signal.get())
    const { place } = current.data as { place: Place }
    signal.set({ ...current, data: { inner: item, place } })
    return true
  }

  const applyStreamPatch = (thread: Thread): 'patched' | 'noop' | 'full' => {
    let changed = false
    for (const group of stream.progress(thread.tools.logs)) {
      if (patchItem(`tools:${group.key}`, group)) changed = true
    }
    if (!thread.live.length) return changed ? 'patched' : 'noop'
    const patch = stream.plan(thread.info.head, thread.live, key => untrack(() => states.get(key).open.get()))
    if (patch.kind === 'full') return 'full'
    if (patch.kind === 'noop') return changed ? 'patched' : 'noop'
    if ('item' in patch && !patchItem(patch.rowKey, patch.item)) return 'full'
    if ('head' in patch && patch.head) {
      const signal = view.rowSignals.get(patch.head.key)
      if (!signal) return 'full'
      rowCache.invalidateTurn(patch.head.key)
      signal.set({ ...untrack(() => signal.get()), data: patch.head })
    }
    return 'patched'
  }

  const render = (): void => {
    const allowFastPatch = !fullRenderPending
    fullRenderPending = false
    unqueue()
    const thread = ctx.threads.get(id)
    lastPaint = performance.now()
    if (allowFastPatch && thread && showing() && history.atEnd && sameStructure(thread) && (thread.live.length || thread.tools.logs.size)) {
      const result = applyStreamPatch(thread)
      if (result === 'noop') return
      if (result === 'patched') {
        if (follow.pinned()) follow.scheduleEnd()
        else if (ctx.threads.older(id) || history.hasOlder) edge.pump()
        return
      }
    }
    lastSnapshot = snapshotOf(thread)
    const problem = ctx.threads.failure(id)
    const state = thread && chatState(thread, () => outboxForThread(ctx, thread).length > 0)
    if (!thread || state !== 'content') {
      stream.reset()
      if (problem) return showSlot(`failed:${problem}`, () => failed(kit, problem, () => void ctx.threads.load(id)))
      if (state === 'empty') return showSlot('empty', () => emptyState(kit, look.empty?.() ?? kit.emptyState({ text: 'No messages yet.' })))
      return showSlot('loading', () => emptyState(kit, <div role="status" className="flex items-center justify-center gap-2 text-sm">{kit.spinner('sm')}Loading chat…</div>))
    }
    const wasShowing = showing()
    const tail = !wasShowing || follow.pinned()
    const reset = tail && !history.atEnd
    if (problem) slot.show(`failed:${problem}`, () => failed(kit, problem, () => void ctx.threads.load(id)))
    else slot.clear()
    view.visible.set(true)
    try {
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
    if (!thread || !sameStructure(thread)) return scheduleRender(true)
    const remaining = streamIntervalMs() - (performance.now() - lastPaint)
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
    if (!unchanged(ctx.threads.get(id))) scheduleRender()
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
    const thread = ctx.threads.get(id)
    if (showing() && history.atEnd && !thread?.turn && unchanged(thread)) {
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
    edge.cancel()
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
