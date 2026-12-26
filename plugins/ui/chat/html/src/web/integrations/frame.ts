import type { Swipe, Way } from '@sand/ui-shell/contract'
import { reportScrollIntent, type Point, type ZoomTarget } from '@sand/ui-kit/contract'
import { listen } from '@sand/reactive'
import { hostPath } from '../../page/protocol'

import {
  hostContext,
  openImage,
  openLink,
  pressKey,
  scrollIntent,
  shortcutKeys,
  showPage,
  sizeChanged,
  swipeEnd,
  swipeMove,
  swipeStart,
  zoomable,
  zoomAnchor,
  zoomBy,
  zoomToggle,
} from '../../page/protocol'

interface Message {
  jsonrpc?: unknown
  id?: unknown
  method?: unknown
  params?: {
    height?: unknown
    url?: unknown
    delta?: unknown
    way?: unknown
    velocity?: unknown
    src?: unknown
    name?: unknown
    key?: unknown
    factor?: unknown
    from?: unknown
    to?: unknown
    at?: unknown
    screen?: unknown
    page?: unknown
  }
}

export interface FrameZoom extends ZoomTarget {
  anchor(screen: Point, page: Point): void
}

export interface FrameEvents {
  resize?(height: number): void
  open(url: string): void
  image(src: string, name: string): void
  key(key: string): void
  swipe?(way: Way): Swipe | undefined
  zoom?: FrameZoom
}

const isPoint = (value: unknown): value is Point =>
  typeof value === 'object' && value !== null && 'x' in value && 'y' in value && Number.isFinite(value.x) && Number.isFinite(value.y)

const isFactor = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0

const isWebUrl = (url: unknown): url is string => {
  if (typeof url !== 'string') return false
  const parsed = URL.parse(url)
  return Boolean(parsed && /^https?:$/.test(parsed.protocol) && parsed.origin !== window.location.origin)
}

const clickedIn = (frame: HTMLIFrameElement) => document.activeElement === frame && navigator.userActivation?.isActive !== false

const post = (frame: HTMLIFrameElement, message: object) => frame.contentWindow?.postMessage({ jsonrpc: '2.0', ...message }, '*')

const loads = new WeakMap<HTMLIFrameElement, () => void>()

export const sandboxedFrame = (title: string, onLoad: () => void) => {
  const frame = document.createElement('iframe')
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.allowFullscreen = true
  frame.setAttribute('aria-label', title)
  frame.className = 'block h-full w-full border-0'
  loads.set(frame, onLoad)
  frame.src = hostPath
  return frame
}

export const showPageIn = (frame: HTMLIFrameElement, html: string) => post(frame, { method: showPage, params: { html } })

export const sendTheme = (frame: HTMLIFrameElement, css: string) => post(frame, { method: hostContext, params: { css } })

export const sendKeys = (frame: HTMLIFrameElement, keys: string[]) => post(frame, { method: shortcutKeys, params: { keys } })

export const sendZoomable = (frame: HTMLIFrameElement) => post(frame, { method: zoomable })

const WAYS: readonly unknown[] = ['left', 'right', 'up', 'down'] satisfies Way[]

const isWay = (value: unknown): value is Way => WAYS.includes(value)

const swipeRelay = (begin: (way: Way) => Swipe | undefined) => {
  let swipe: Swipe | undefined
  return ({ method, params }: Message) => {
    if (method === swipeStart) swipe = isWay(params?.way) ? begin(params.way) : undefined
    if (method === swipeMove && typeof params?.delta === 'number') swipe?.move(params.delta)
    if (method === swipeEnd && typeof params?.velocity === 'number') {
      swipe?.end(params.velocity)
      swipe = undefined
    }
  }
}

const receivers = new Map<MessageEventSource, (data: Message | null) => void>()

const dispatch = ({ source, data }: MessageEvent) => {
  if (source) receivers.get(source)?.(data)
}

export const listenToFrame = (frame: HTMLIFrameElement, events: FrameEvents) => {
  const relaySwipe = swipeRelay(way => events.swipe?.(way))
  const source = frame.contentWindow
  if (!source) throw new Error('Attach the frame before listening')
  const load = loads.get(frame)
  const stop = load && listen(frame, 'load', load)
  if (!receivers.size) window.addEventListener('message', dispatch)
  receivers.set(source, message => {
    if (source !== frame.contentWindow || message?.jsonrpc !== '2.0') return
    const params = message.params ?? {}
    if (message.method === sizeChanged && typeof params.height === 'number') {
      events.resize?.(params.height)
      return
    }
    if (message.method === pressKey && typeof params.key === 'string') {
      events.key(params.key)
      return
    }
    if (message.method === zoomAnchor && isPoint(params.screen) && isPoint(params.page)) {
      events.zoom?.anchor(params.screen, params.page)
      return
    }
    if (message.method === zoomBy && isFactor(params.factor) && isPoint(params.from) && isPoint(params.to)) {
      events.zoom?.zoom({ factor: params.factor, from: params.from, to: params.to })
      return
    }
    if (message.method === zoomToggle && isPoint(params.at)) {
      events.zoom?.toggle(params.at)
      return
    }
    if (message.method === scrollIntent && (params.way === 'up' || params.way === 'down')) {
      reportScrollIntent(frame, params.way)
      return
    }
    if (!clickedIn(frame)) return
    if (message.method === openLink && isWebUrl(params.url)) {
      events.open(params.url)
      post(frame, { id: message.id, result: {} })
      return
    }
    if (message.method === openImage && typeof params.src === 'string') {
      events.image(params.src, typeof params.name === 'string' ? params.name : '')
      return
    }
    relaySwipe(message)
  })
  return () => {
    stop?.()
    receivers.delete(source)
    if (!receivers.size) window.removeEventListener('message', dispatch)
  }
}
