interface ScreenSize {
  width: number
  height: number
}

interface Box extends ScreenSize {
  left: number
  top: number
}

interface DevicePoint extends ScreenSize {
  x: number
  y: number
}

interface DragOrigin {
  clientX: number
  clientY: number
  point: DevicePoint
  startedAt: number
  moved: boolean
}

const TAP_SLOP_PX = 8
const SCROLL_SCALE = 0.04

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max)
}

function fittedRect(box: Box, device: ScreenSize): Box {
  if (box.width <= 0 || box.height <= 0 || device.width <= 0 || device.height <= 0) return box
  const boxRatio = box.width / box.height
  const devRatio = device.width / device.height
  if (boxRatio > devRatio) {
    const width = box.height * devRatio
    return { left: box.left + (box.width - width) / 2, top: box.top, width, height: box.height }
  }
  const height = box.width / devRatio
  return { left: box.left, top: box.top + (box.height - height) / 2, width: box.width, height }
}

function toDevicePoint(clientX: number, clientY: number, box: Box, device: ScreenSize): DevicePoint | undefined {
  if (device.width <= 0 || device.height <= 0) return undefined
  const rect = fittedRect(box, device)
  if (rect.width <= 0 || rect.height <= 0) return undefined
  const nx = clamp((clientX - rect.left) / rect.width, 0, 1)
  const ny = clamp((clientY - rect.top) / rect.height, 0, 1)
  return {
    x: Math.round(nx * device.width),
    y: Math.round(ny * device.height),
    width: device.width,
    height: device.height,
  }
}

type KeyAction<Key> = { type: 'key'; key: Key } | { type: 'text'; text: string }

export const keyMapper = <Key extends string>(keys: Record<string, Key>) =>
  (event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>): KeyAction<Key> | undefined => {
    if (event.ctrlKey || event.metaKey || event.altKey) return undefined
    const mapped = keys[event.key]
    if (mapped) return { type: 'key', key: mapped }
    if (event.key.length === 1) return { type: 'text', text: event.key }
    return undefined
  }

function wheelToControlAction(
  event: Pick<WheelEvent, 'clientX' | 'clientY' | 'deltaX' | 'deltaY'>,
  box: Box,
  device: ScreenSize,
) {
  const point = toDevicePoint(event.clientX, event.clientY, box, device)
  if (!point) return undefined
  return {
    type: 'scroll' as const,
    ...point,
    dx: Math.round(-event.deltaX * SCROLL_SCALE * 100) / 100,
    dy: Math.round(-event.deltaY * SCROLL_SCALE * 100) / 100,
  }
}

function pointerFinishAction(origin: DragOrigin, end: DevicePoint, now: number) {
  if (!origin.moved) return { type: 'tap' as const, ...end }
  const durationMs = clamp(Math.round(now - origin.startedAt), 60, 2000)
  return {
    type: 'swipe' as const,
    x1: origin.point.x,
    y1: origin.point.y,
    x2: end.x,
    y2: end.y,
    width: end.width,
    height: end.height,
    durationMs,
  }
}

function exceedsTapSlop(origin: DragOrigin, clientX: number, clientY: number) {
  return Math.hypot(clientX - origin.clientX, clientY - origin.clientY) > TAP_SLOP_PX
}

type ScreenAction<Key extends string> =
  | KeyAction<Key>
  | NonNullable<ReturnType<typeof wheelToControlAction>>
  | ReturnType<typeof pointerFinishAction>

export function screenInput<Key extends string>(
  boxOf: () => Box,
  stream: { size: { get(): ScreenSize }; sendControl(action: ScreenAction<Key>): Promise<unknown> },
  keyToControlAction: ReturnType<typeof keyMapper<Key>>,
  touch?: (phase: 'down' | 'move' | 'up', point: DevicePoint) => boolean,
) {
  let drag: DragOrigin | undefined

  function onPointerDown(event: PointerEvent) {
    if (event.button !== 0) return
    const target = event.currentTarget as HTMLElement
    target.focus()
    target.setPointerCapture?.(event.pointerId)
    const point = toDevicePoint(event.clientX, event.clientY, boxOf(), stream.size.get())
    if (!point) return
    drag = { clientX: event.clientX, clientY: event.clientY, point, startedAt: performance.now(), moved: false }
    touch?.('down', point)
  }

  function onPointerMove(event: PointerEvent) {
    if (!drag) return
    if (!drag.moved && exceedsTapSlop(drag, event.clientX, event.clientY)) drag.moved = true
    if (!drag.moved || !touch) return
    const point = toDevicePoint(event.clientX, event.clientY, boxOf(), stream.size.get())
    if (point) touch('move', point)
  }

  function onPointerUp(event: PointerEvent) {
    if (!drag) return
    const origin = drag
    drag = undefined
    const point = toDevicePoint(event.clientX, event.clientY, boxOf(), stream.size.get()) ?? origin.point
    if (touch?.('up', point)) return
    void stream.sendControl(pointerFinishAction(origin, point, performance.now()))
  }

  function onWheel(event: WheelEvent) {
    event.preventDefault()
    const action = wheelToControlAction(event, boxOf(), stream.size.get())
    if (action) void stream.sendControl(action)
  }

  function onKeyDown(event: KeyboardEvent) {
    const action = keyToControlAction(event)
    if (!action) return
    event.preventDefault()
    void stream.sendControl(action)
  }

  function onPaste(event: ClipboardEvent) {
    const text = event.clipboardData?.getData('text')
    if (!text) return
    event.preventDefault()
    void stream.sendControl({ type: 'text', text })
  }

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel: () => {
      drag = undefined
    },
    onWheel,
    onKeyDown,
    onPaste,
  }
}

export { exceedsTapSlop, fittedRect, pointerFinishAction, toDevicePoint, wheelToControlAction, type ScreenSize }
