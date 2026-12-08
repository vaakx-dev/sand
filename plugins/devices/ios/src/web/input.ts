import type { IosControlAction, IosKey, IosScreenSize } from '../contract'

interface Box {
  left: number
  top: number
  width: number
  height: number
}

interface DevicePoint {
  x: number
  y: number
  width: number
  height: number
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

const KEY_MAP: Record<string, IosKey> = {
  Enter: 'enter',
  Backspace: 'delete',
  Tab: 'tab',
  Escape: 'escape',
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max)
}

function fittedRect(box: Box, device: IosScreenSize): Box {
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

function toDevicePoint(clientX: number, clientY: number, box: Box, device: IosScreenSize): DevicePoint | undefined {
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

function keyToControlAction(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>): IosControlAction | undefined {
  if (event.ctrlKey || event.metaKey || event.altKey) return undefined
  const mapped = KEY_MAP[event.key]
  if (mapped) return { type: 'key', key: mapped }
  if (event.key.length === 1) return { type: 'text', text: event.key }
  return undefined
}

function wheelToControlAction(
  event: Pick<WheelEvent, 'clientX' | 'clientY' | 'deltaX' | 'deltaY'>,
  box: Box,
  device: IosScreenSize,
): IosControlAction | undefined {
  const point = toDevicePoint(event.clientX, event.clientY, box, device)
  if (!point) return undefined
  return {
    type: 'scroll',
    ...point,
    dx: Math.round(-event.deltaX * SCROLL_SCALE * 100) / 100,
    dy: Math.round(-event.deltaY * SCROLL_SCALE * 100) / 100,
  }
}

function pointerFinishAction(origin: DragOrigin, end: DevicePoint, now: number): IosControlAction {
  if (!origin.moved) return { type: 'tap', ...end }
  const durationMs = clamp(Math.round(now - origin.startedAt), 60, 2000)
  return {
    type: 'swipe',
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

export {
  TAP_SLOP_PX,
  exceedsTapSlop,
  fittedRect,
  keyToControlAction,
  pointerFinishAction,
  toDevicePoint,
  wheelToControlAction,
  type Box,
  type DevicePoint,
  type DragOrigin,
}
