import { describe, expect, test } from 'bun:test'
import { exceedsTapSlop, fittedRect, pointerFinishAction, toDevicePoint, wheelToControlAction } from '../src/web/input'

describe('device screen input', () => {
  const box = { left: 100, top: 50, width: 400, height: 400 }
  const device = { width: 1000, height: 2000 }

  test('maps pointer coordinates inside pillarboxed canvas and clamps out-of-bounds clicks', () => {
    const fitted = fittedRect(box, device)
    expect(fitted).toEqual({ left: 200, top: 50, width: 200, height: 400 })
    expect(toDevicePoint(300, 250, box, device)).toEqual({ x: 500, y: 1000, width: 1000, height: 2000 })
    expect(toDevicePoint(120, 10, box, device)).toEqual({ x: 0, y: 0, width: 1000, height: 2000 })
  })

  test('distinguishes tap from swipe using slop threshold', () => {
    const startPoint = { x: 200, y: 400, width: 1000, height: 2000 }
    const origin = { clientX: 240, clientY: 130, point: startPoint, startedAt: 1000, moved: false }
    expect(exceedsTapSlop(origin, 244, 133)).toBe(false)
    expect(exceedsTapSlop(origin, 255, 130)).toBe(true)

    expect(pointerFinishAction(origin, startPoint, 1080)).toEqual({ type: 'tap', ...startPoint })
    const movedOrigin = { ...origin, moved: true }
    expect(pointerFinishAction(movedOrigin, { x: 200, y: 900, width: 1000, height: 2000 }, 1220)).toEqual({
      type: 'swipe',
      x1: 200,
      y1: 400,
      x2: 200,
      y2: 900,
      width: 1000,
      height: 2000,
      durationMs: 220,
    })
  })

  test('maps wheel events to control actions', () => {
    expect(wheelToControlAction({ clientX: 300, clientY: 250, deltaX: 0, deltaY: 100 }, box, device)).toEqual({
      type: 'scroll',
      x: 500,
      y: 1000,
      width: 1000,
      height: 2000,
      dx: -0,
      dy: -4,
    })
  })
})
