import { batch, derive, effect, onTimeout, sig, untrack, type Sig } from '@sand/reactive'
import type { Kit } from '@sand/ui-kit/contract'
import { errorMessage } from '@sand/util'
import type { PaletteItem, PaletteItemAction, PalettePage } from '../contract'
import { actionsPage } from './actions'
import { lateRows } from './later'
import { entries, loadItems } from './load'
import type { PageMemory, PageNav } from './nav'
import type { Used } from './rank'
import { wide } from './wide'

export type PageModel = ReturnType<typeof pageModel>

type Run = () => void | Promise<void>

interface ModelParts {
  kit: Kit
  page: PalettePage
  nav: PageNav
  initial: string
  used: Used
  sourcesVersion?: Sig<number>
}

const draftOf = (page: PalettePage, memory: PageMemory, initial: string) => {
  memory.text ??= sig(page.field?.value ?? initial)
  return memory.text
}

const emptyText = (page: PalettePage, query: string) => {
  if (typeof page.empty === 'function') return page.empty(query)
  if (page.empty !== undefined) return page.empty
  return page.field || page.review ? '' : 'No matches'
}

export const pageModel = ({ page, nav, initial, used, sourcesVersion }: ModelParts) => {
  const field = page.field
  const memory = nav.memory(page)
  const text = draftOf(page, memory, initial)
  let restored = memory.selected
  const local = sig<PaletteItem[]>([])
  const loads = sig(0)
  const reloads = sig(0)
  const fills = sig(0)
  const busy = sig(false)
  const failure = sig('')
  const progress = sig('')
  const searching = sig(!page.browse)
  const selected = sig(field ? -1 : 0)

  const reload = () => reloads.update(count => count + 1)

  const advance = (next: PalettePage) => {
    memory.selected = selected.get()
    nav.push(next)
  }

  const closeAndRun = (run: Run) => {
    nav.close(page)
    return Promise.resolve().then(run).catch(nav.fail)
  }

  const runThenBack = (run: Run) => {
    const to = nav.trail().indexOf(page) - 1
    void Promise.resolve()
      .then(run)
      .then(() => {
        if (!nav.isTop(page)) return
        if (to >= 0) nav.back(to)
        else reload()
      }, nav.fail)
  }

  const fill = (value: string) => {
    text.set(value)
    fills.update(count => count + 1)
  }

  const choose = (item: PaletteItem | undefined) => {
    if (!item || item.disabled) return
    if (item.page) return advance(item.page())
    if (item.fill !== undefined) return fill(item.fill)
    if (item.returnAfter) return runThenBack(() => item.run?.())
    void closeAndRun(() => item.run?.())
  }

  const unselected = () => Boolean(field) || (Boolean(page.browse) && !searching.get() && !wide.get())

  const keepSelection = (change: () => void) =>
    untrack(() =>
      batch(() => {
        const chosen = results.get()[selected.get()]?.id
        change()
        const at = results.get().findIndex(item => item.id === chosen)
        if (at >= 0) selected.set(at)
        else if (!unselected()) selected.set(0)
      }),
    )

  const late = lateRows(page.later?.() ?? [], keepSelection)
  const results = derive(() => [...local.get(), ...late.items.get()])

  const selectIndex = (index: number) => {
    const count = results.get().length
    if (count === 0) return selected.set(-1)
    selected.set(((index % count) + count) % count)
  }

  const box = {
    selected,
    select: selectIndex,
    clear: () => selected.set(-1),
    next: () => selectIndex(selected.get() < 0 ? 0 : selected.get() + 1),
    prev: () => selectIndex(selected.get() < 0 ? results.get().length - 1 : selected.get() - 1),
    choose: (index: number) => choose(results.get()[index]),
    pick() {
      const index = selected.get()
      if (index < 0 || index >= results.get().length) return false
      choose(results.get()[index])
      return true
    },
  }

  const present = (items: PaletteItem[]) =>
    batch(() => {
      local.set(items)
      const index = restored ?? (unselected() ? -1 : 0)
      restored = undefined
      if (index < 0 || items.length === 0) selected.set(-1)
      else selected.set(Math.min(index, items.length - 1))
      loads.update(count => count + 1)
    })

  effect(() => {
    const query = text.get()
    reloads.get()
    sourcesVersion?.get()
    let current = true
    untrack(() => late.search(query))
    const load = () =>
      void Promise.resolve()
        .then(() => loadItems(page, query, used))
        .then(items => {
          if (current) present(items)
        }, nav.fail)
    if (page.delay) onTimeout(load, page.delay)
    else load()
    return () => {
      current = false
    }
  })

  const runAction = (action: PaletteItemAction) => {
    if (!action.returnAfter) return closeAndRun(() => action.run())
    return Promise.resolve()
      .then(() => action.run())
      .then(() => {
        if (nav.isTop(page)) reload()
      }, nav.fail)
  }

  const openActions = () => {
    const item = untrack(() => results.get()[selected.get()])
    if (!item?.actions?.length) return false
    advance(actionsPage(item))
    return true
  }

  const attempt = async (work: () => Promise<void>) => {
    if (busy.get()) return
    busy.set(true)
    failure.set('')
    const release = nav.hold(page)
    try {
      await work()
    } catch (error) {
      if (nav.isTop(page)) failure.set(errorMessage(error))
      else nav.fail(error)
      progress.set('')
      busy.set(false)
    } finally {
      release()
    }
  }

  const submit = () =>
    attempt(async () => {
      if (!field || !field.action(text.get()).enabled) return busy.set(false)
      const next = await field.submit(text.get())
      if (next) advance(next)
      else nav.close(page)
    })

  const confirm = () =>
    attempt(async () => {
      await page.review?.run(line => progress.set(line))
      nav.close(page)
    })

  const enter = () => {
    if (box.pick()) return
    if (field) void submit()
    else if (page.review) void confirm()
  }

  const empty = derive(() => (!loads.get() || results.get().length || late.pending.get() ? '' : emptyText(page, text.get())))

  const action = derive(() => {
    loads.get()
    return field?.action(text.get())
  })

  const card = derive(() => {
    loads.get()
    return page.card?.(text.get())
  })

  return {
    page,
    nav,
    text,
    fills,
    busy,
    failure,
    progress,
    box,
    empty,
    late,
    rows: derive(() => entries(results.get())),
    action,
    card,
    nested: nav.trail().length > 1,
    searching,
    runAction,
    openActions,
    submit,
    confirm,
    enter,
  }
}
