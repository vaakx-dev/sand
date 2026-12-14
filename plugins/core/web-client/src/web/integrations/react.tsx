import { collectScope, disposeAll, effect, onIdle, sig, useComputed, useSignal, type Derive, type ReadableSignal, type Sig } from '@sand/reactive'
import { DomNode, HybridNode, type HybridContent, type DomBridge } from '@sand/ui'
import { createContext, useContext, isValidElement, Fragment, useLayoutEffect, useMemo, useState, type ReactElement, type ReactNode } from 'react'

const loadPluginView = () => import('./root')

export function preparePluginViews(report: (error: unknown) => void) {
  let active = true
  let release: (() => void) | undefined
  void loadPluginView()
    .then(({ retainViews }) => {
      if (!active) return
      release = onIdle(() => {
        release = retainViews()
      })
    })
    .catch(report)
  return () => {
    active = false
    release?.()
  }
}

const tag = 'sand-plugin-view'
interface ViewOptions {
  when?(): boolean
  connect?(host: HTMLElement): void
}
const trees = new WeakMap<Node, ReactElement>()
const bridge = createContext<typeof DomBridge | null>(null)

function connect(host: HTMLElement, tree: ReactElement, options?: ViewOptions) {
  let active = true
  let unmount: (() => void) | undefined
  let started = false
  const start = async () => {
    if (started) return
    started = true
    const { mountView } = await loadPluginView()
    if (!active) return
    const root = options?.connect ? host.appendChild(document.createElement('span')) : host
    root.style.display = 'contents'
    unmount = mountView(root, tree, bridge)
  }
  const { scope } = collectScope(() => {
    options?.connect?.(host)
    if (!options?.when) void start()
    else
      effect(() => {
        if (!started && options.when?.()) void start()
      })
  })
  return () => {
    active = false
    disposeAll(scope)
    unmount?.()
    host.replaceChildren()
  }
}

export function reactView(tree: ReactElement, options?: ViewOptions): HTMLElement {
  if (!customElements.get(tag)) {
    customElements.define(
      tag,
      class extends HTMLElement {
        start!: () => () => void
        private stop?: () => void
        connectedCallback() {
          this.stop ??= this.start()
        }
        disconnectedCallback() {
          queueMicrotask(() => {
            if (this.isConnected) return
            this.stop?.()
            this.stop = undefined
          })
        }
      },
    )
  }
  const host = document.createElement(tag)
  host.style.display = 'contents'
  if (!options) trees.set(host, tree)
  return Object.assign(host, { start: () => connect(host, tree, options) })
}

function DomSlot({ node }: { node: Node }) {
  const Bridge = useContext(bridge)

  const mount = useMemo(
    () => (host: HTMLDivElement) => {
      host.append(node)
    },
    [node],
  )
  if (!Bridge) return <DomNode node={node} />
  return <Bridge className="sand-dom-slot" style={{ display: 'contents' }} mount={mount} />
}

export type DomContent = Node | string | number | boolean | null | undefined | DomContent[] | (() => DomContent)
export type ViewContent = HybridContent

export function slot(value: ViewContent): ReactNode {
  if (isValidElement(value)) return value
  if (value instanceof Node) return trees.get(value) ?? <DomSlot node={value} />
  if (Array.isArray(value)) return value.map((item, index) => <Fragment key={index}>{slot(item)}</Fragment>)
  if (typeof value === 'function' || (value && typeof value === 'object')) return <HybridNode value={value} />
  return value
}

type Source<T> = ReadableSignal<T> | Derive<T> | (() => T)
type WatchProps<T> = { source: Source<T>; children: (value: T) => ViewContent }

function Branch<T>({ value, children }: { value: T; children: WatchProps<T>['children'] }) {
  const { value: content, scope } = useMemo(() => collectScope(() => children(value)), [value, children])
  useLayoutEffect(() => () => disposeAll(scope), [scope])
  return slot(content)
}

function ReadSignal<T>({ source, children }: WatchProps<T> & { source: ReadableSignal<T> }) {
  return <Branch value={useSignal(source)}>{children}</Branch>
}
function ReadComputed<T>({ source, children }: WatchProps<T> & { source: () => T }) {
  return <Branch value={useComputed(source)}>{children}</Branch>
}
export function Watch<T>({ source, children }: WatchProps<T>) {
  return !('get' in source) ? <ReadComputed source={source}>{children}</ReadComputed> : <ReadSignal source={source}>{children}</ReadSignal>
}

export function When({ source, children }: { source: Source<boolean>; children: () => ViewContent }) {
  return <Watch source={source}>{shown => (shown ? children() : null)}</Watch>
}

function Row<T>({ item, children }: { item: T; children: (row: Sig<T>) => ViewContent }) {
  const [row] = useState(() => sig(item))
  useLayoutEffect(() => row.set(item), [item, row])
  return <Branch value={row}>{children}</Branch>
}

export function Rows<T>({
  items,
  identify,
  children,
}: {
  items: ReadableSignal<T[]> | Derive<T[]>
  identify: (item: T) => string | number
  children: (row: Sig<T>) => ViewContent
}) {
  return useSignal(items).map(item => (
    <Row key={identify(item)} item={item}>
      {children}
    </Row>
  ))
}

export function menuTarget(
  handlers: {
    onPointerDown(event: PointerEvent): void
    onPointerMove(event: PointerEvent): void
    onPointerUp(event: PointerEvent): void
    onPointerCancel(event: PointerEvent): void
    onContextMenu(event: MouseEvent): void
    onClick(event: MouseEvent): void
    onSelectStart?(event: Event): void
  },
  stop = false,
) {
  return (node: HTMLElement | null) => {
    if (!node) return
    const controller = new AbortController()
    const on = <K extends keyof HTMLElementEventMap>(name: K, run: (event: HTMLElementEventMap[K]) => void, halt = false) =>
      node.addEventListener(
        name,
        event => {
          if (halt) event.stopPropagation()
          run(event)
        },
        { signal: controller.signal },
      )
    on('pointerdown', handlers.onPointerDown, stop)
    on('pointermove', handlers.onPointerMove)
    on('pointerup', handlers.onPointerUp)
    on('pointercancel', handlers.onPointerCancel)
    on('contextmenu', handlers.onContextMenu, stop)
    on('click', handlers.onClick)
    if (handlers.onSelectStart) on('selectstart', handlers.onSelectStart)
    return () => controller.abort()
  }
}
