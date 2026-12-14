import {
  collectScope,
  disposeAll,
  effect,
  lazyValues,
  running,
  sig,
  untrack,
  type Lazy,
} from '@sand/reactive'
import { isDomNode, mountReact, type HybridContent } from '@sand/ui'
import type { ProjectShown } from '@sand/web-client/contract'
import type { Child } from '@vaakx-dev/vrui'
import { event, service, type Context, type Dispose } from 'drydock'
import { createElement, type ReactElement } from 'react'

export type ShellState = 'phone' | 'drawer' | 'wide'

export type MaybeReactive<T> = T | (() => T) | { get(): T }
export type ShellChild = HybridContent
export type ShellElement = HTMLElement | ReactElement | null
export type RowChild = Child

export interface Route {
  kind: string
  id?: string
  tab?: string
}

export const statuses = ['waiting', 'team', 'ready', 'merging', 'running', 'merged', 'done', 'failed', 'stopped'] as const

export type Status = (typeof statuses)[number]

export interface MenuAction {
  id: string
  label: string
  icon?: string
  order?: number
  group?: string
  quick?: boolean
  tile?: boolean
  active?: boolean
  danger?: boolean
  dot?: () => boolean
  count?: () => number
  confirm?: string
  choices?: MenuChoice[]
  ask?: MenuAsk
  run(): void | Promise<unknown>
}

export interface MenuChoice {
  id: string
  label: string
  tip?(): string
  run(): void | Promise<unknown>
}

export interface MenuAsk {
  placeholder: string
  tip: string
  submit: string
  preview(text: string): string | undefined
  run(text: string): void | Promise<unknown>
}

interface NavBase {
  id: string
  label: string
  icon: string
  order?: number
  place?: 'top' | 'nav' | 'foot' | 'foot-end'
  look?: 'row' | 'field' | 'alert'
  summary?(): string
  detail?(): string
  keys?: string
  count?(): number
  dot?(): boolean
  current?(): boolean
}

export type NavItem = NavBase & ({ to: Route; run?: never; prefetch?: never } | { run(): void; prefetch?(): void; to?: never })

export type GroupAction = { label: string; icon: string } & ({ run(): void } | { menu(): MenuAction[] })

export type Fold = 'open' | 'closed'

export interface RowPlace {
  label: string
  mark?(): RowChild
}

export interface Row {
  id: string
  label: string
  end?: string
  at?: number
  lead?(): RowChild
  detail?(): RowChild
  status?: Status
  quiet?: boolean
  place?: RowPlace
  trail?(): RowChild
}

export interface ShellRow extends Row {
  to: Route
  folder?: string
  menu?(): MenuAction[]
}

export interface ShellGroup {
  id: string
  label: string
  action?: GroupAction
  fold?: Fold
  icon?(open: boolean): string
  menu?(): MenuAction[]
  rows: ShellRow[]
  empty?: string
}

export interface ShellSection {
  id: string
  order?: number
  groups(): ShellGroup[]
}

export type AsideKind = 'card' | 'panel' | 'drawer'

export interface Aside<TView extends ShellElement = HTMLElement, THead extends ShellChild = RowChild> {
  id: string
  kind: AsideKind
  label: string
  icon: string
  order?: number
  shows(route: Route): boolean
  head?(route: () => Route): THead
  render(route: () => Route): TView
}

export type AnyAside = Aside<ShellElement, ShellChild>

export interface SubjectProject extends Pick<ProjectShown, 'name' | 'icon'> {
  id: string
}

export interface SubjectProjects {
  list: SubjectProject[]
  picked: SubjectProject
  pick(project: string): void
}

export interface Subject {
  session: string
  device: string
  cwd?: string
  draft?: boolean
  projects?: SubjectProjects
}

export type SubjectSource = (route: Route) => Subject | undefined

export interface ScreenNav {
  label: string
  render(): ShellElement
}

export type BackTo = () => (() => void) | undefined

export interface Screen {
  head(): ShellChild
  back?(): Route | undefined
  main(): ShellElement
  ready?(): boolean
  nav?: ScreenNav
  split?: boolean
  column?: boolean
}

export interface RouteSpec {
  kind: string
  order?: number
  lands?: boolean
  render(route: () => Route): Screen
  prefetch?(route: Route): void
}

export type SheetSize = 'sm' | 'md' | 'lg'

export type SheetLook = 'form' | 'bare' | 'list' | 'search' | 'viewer'

export interface SheetSpec {
  label: MaybeReactive<string>
  title?: MaybeReactive<string>
  back?: BackTo
  look?: SheetLook
  size?: SheetSize
  closeButton?: false
  alert?: boolean
  head?(close: () => void): ShellChild
  body(close: () => void): ShellChild
  foot?(close: () => void): ShellChild
  onKeyDown?(event: KeyboardEvent): void
  onClose?(): void
}

export interface SheetHandle {
  close(): void
}

export type Place = 'overlay' | 'top'

export type Way = 'left' | 'right' | 'up' | 'down'

export interface Swipe {
  move(dx: number): void
  end(velocity: number): void
}

export interface Shell {
  nav(item: NavItem): Dispose
  section(section: ShellSection): Dispose
  route(spec: RouteSpec): Dispose
  open(route: Route, options?: { replace?: boolean }): void
  land(options?: { forget?: Route }): void
  link(route: Route): string
  back(): void
  current(): Route
  requested(): Route
  state(): ShellState
  sheet(spec: SheetSpec): SheetHandle
  aside<TView extends ShellElement = ShellElement, THead extends ShellChild = ShellChild>(spec: Aside<TView, THead>): Dispose
  showAside(id: string, open: boolean): void
  asideOpen(id: string): boolean
  showChat(): void
  subject(source: SubjectSource): Dispose
  subjectOf(route: Route): Subject | undefined
  row(row: () => ShellRow): HTMLElement
  mount(where: Place, view: ShellElement, order?: number): Dispose
  swipe(way: Way): Swipe | undefined
}

export const pageParts = {
  app: 'The whole page under any background, holding the sidebar and the main column',
  sidebar: 'The sidebar with search, bots and threads; a drawer on phones',
  main: 'The main column beside the sidebar: its header and the open chat or page',
  header: 'The bar at the top of the main column and of settings',
  aside: 'A side panel, drawer or card opened beside the chat, like details',
  transcript: "The scrolling list of a chat's messages",
  'user-message': 'The bubble of a message you sent',
  'agent-message': "The text of an agent's reply",
  composer: 'The box you type messages in',
  settings: 'The body of a settings page',
  sheet: 'A sheet or dialog over the page',
} as const

export type PagePart = keyof typeof pageParts

export const shell = service<Shell>('shell')
export const shellChange = event<(state: ShellState, route: Route) => void>('shell.change')

const loose = (where: Place, view: ShellElement, order: number): Dispose => {
  const host = document.getElementById('stage') ?? document.body
  const wrapper = document.createElement('div')
  wrapper.className = 'relative w-full max-h-96 shrink-0 overflow-auto'
  wrapper.dataset.place = where
  wrapper.style.order = String(Math.round(order * 10))
  let unmountReact: (() => void) | undefined
  if (isDomNode(view)) {
    wrapper.appendChild(view)
  } else {
    unmountReact = mountReact(createElement('div', { style: { display: 'contents' } }, view), wrapper)
  }
  host.appendChild(wrapper)
  return () => {
    unmountReact?.()
    wrapper.remove()
  }
}

export const place = (ctx: Context, where: Place, view: ShellElement | (() => ShellElement), order = 0) =>
  ctx.watch(shell, found => {
    if (!running(ctx)) return
    const { value, scope } = typeof view === 'function' ? collectScope(view) : { value: view, scope: [] }
    const unmount = found ? found.mount(where, value, order) : loose(where, value, order)
    return () => {
      void unmount()
      disposeAll(scope)
    }
  })

export const sheetSlot = (ctx: Context) => {
  let found: Shell | undefined
  let current: { handle: SheetHandle; scope: Dispose[] } | undefined
  let waiting: (() => SheetSpec) | undefined
  const close = () => {
    waiting = undefined
    const shown = current
    current = undefined
    shown?.handle.close()
    disposeAll(shown?.scope ?? [])
  }
  const open = (build: () => SheetSpec) => {
    if (!running(ctx)) return
    if (!found) return void (waiting = build)
    waiting = undefined
    const before = current
    const { value: spec, scope } = collectScope(build)
    const shown = {
      scope,
      handle: found.sheet({
        ...spec,
        onClose() {
          if (current === shown) current = undefined
          disposeAll(scope)
          spec.onClose?.()
        },
      }),
    }
    current = shown
    before?.handle.close()
    disposeAll(before?.scope ?? [])
  }
  ctx.watch(shell, next => {
    found = next
    if (next && waiting) open(waiting)
    return () => {
      close()
      found = undefined
    }
  })
  return { open, close, isOpen: () => Boolean(current ?? waiting) }
}

export const lazySheetSlot = <T>(ctx: Context, load: Lazy<T>) => {
  const slot = sheetSlot(ctx)
  const parts = lazyValues<T>(ctx)
  const wanted = sig<((loaded: T) => SheetSpec) | undefined>(undefined)
  const show = (build: (loaded: T) => SheetSpec, loaded: T | undefined) => {
    wanted.set(undefined)
    if (loaded !== undefined) slot.open(() => build(loaded))
  }
  ctx.effect(() =>
    effect(() => {
      const build = wanted.get()
      if (build && parts.settled(load)) untrack(() => show(build, parts.value(load)))
    }),
  )
  const prefetch = () => parts.prefetch(load)
  return {
    open(build: (loaded: T) => SheetSpec) {
      prefetch()
      wanted.set(build)
    },
    close() {
      wanted.set(undefined)
      slot.close()
    },
    isOpen: () => slot.isOpen() || wanted.get() !== undefined,
    prefetch,
  }
}
