import { afterAll, beforeAll, expect, test } from 'bun:test'
import { followDrag as follow, Slide } from '@sand/ui'

const FRAME_MS = 16

const frames = new Map<number, FrameRequestCallback>()
const timers = new Map<number, { at: number; fn: () => void }>()
let lastId = 0
let clock = 0

const realNow = performance.now

beforeAll(() => {
  performance.now = () => clock
  Object.assign(globalThis, {
    window: {
      requestAnimationFrame: (frame: FrameRequestCallback) => {
        lastId += 1
        frames.set(lastId, frame)
        return lastId
      },
      cancelAnimationFrame: (id: number) => frames.delete(id),
      setTimeout: (fn: () => void, ms = 0) => {
        lastId += 1
        timers.set(lastId, { at: clock + ms, fn })
        return lastId
      },
      clearTimeout: (id: number) => timers.delete(id),
    },
  })
})
afterAll(() => {
  performance.now = realNow
  Reflect.deleteProperty(globalThis, 'window')
})

const tick = () => {
  clock += FRAME_MS
  const due = [...frames.values()]
  frames.clear()
  for (const frame of due) frame(clock)
  for (const [id, timer] of [...timers]) {
    if (timer.at > clock) continue
    timers.delete(id)
    timer.fn()
  }
}

const play = (slide: Slide) => {
  const seen = [slide.at()]
  while (frames.size || timers.size) {
    tick()
    seen.push(slide.at())
  }
  return seen
}

const largestJump = (seen: number[]) => Math.max(...seen.slice(1).map((at, index) => Math.abs(at - seen[index]!)))

test('a slide caught mid-settle stays under the finger, and a reversed flick lands exactly on the new end without a jump', () => {
  const slide = new Slide(0)
  slide.aim(1)
  for (let frame = 0; frame < 6; frame++) tick()
  const caught = slide.at()
  expect(caught).toBeGreaterThan(0)
  expect(caught).toBeLessThan(1)

  slide.hold(caught)
  expect(slide.at()).toBe(caught)
  expect(slide.visual()).toBe(caught)
  expect(slide.transition('transform')).toBe('none')
  expect(timers.size).toBe(0)

  slide.aim(0)
  slide.release(-0.004)
  expect(slide.visual()).toBe(0)
  expect(slide.transition('transform')).toContain('transform ')
  const seen = play(slide)
  expect(seen.every(at => at >= 0 && at <= 1)).toBe(true)
  expect(largestJump(seen)).toBeLessThan(0.25)
  expect(seen.at(-1)).toBe(0)
  expect(slide.transition('transform')).toBe('none')
})

test('a fast flick settles sooner than a slow release from the same place', () => {
  const settleFrames = (velocity: number) => {
    const slide = new Slide(0)
    slide.hold(0.4)
    slide.aim(1)
    slide.release(velocity)
    return play(slide).length
  }
  expect(settleFrames(0.01)).toBeLessThan(settleFrames(0))
})

test('follow coalesces multiple move events into one swipe.move per frame and flushes on end', () => {
  const moves: number[] = []
  let endVelocity: number | undefined
  const drag = follow(
    {
      move: delta => moves.push(delta),
      end: velocity => {
        endVelocity = velocity
      },
    },
    10,
    0,
  )

  drag.move(25, 4)
  drag.move(50, 8)
  drag.move(90, 12)
  expect(moves).toEqual([])
  expect(frames.size).toBe(1)

  tick()
  expect(moves).toEqual([80])

  drag.move(120, 20)
  drag.move(150, 24)
  drag.end(28, 170)
  expect(moves).toEqual([80, 160])
  expect(frames.size).toBe(0)
  expect(endVelocity).toBeGreaterThan(0)
})

test('a flick sampled only at release carries its full distance and speed, but a hold loses momentum', () => {
  const distances: number[] = []
  const speeds: number[] = []
  const swipe = { move: (delta: number) => distances.push(delta), end: (speed: number) => speeds.push(speed) }
  follow(swipe, 100, 50).end(90, 340)
  const held = follow(swipe, 100, 50)
  held.move(340, 90)
  held.end(300)
  expect(distances).toEqual([240, 240])
  expect(speeds).toEqual([6, 0])
})

test('Slide.moving stays true through hold and spring animation until rested or placed', () => {
  let settledAt: number | undefined
  const slide = new Slide(0, at => {
    settledAt = at
  })

  expect(slide.moving()).toBe(false)
  slide.hold(0.4)
  expect(slide.moving()).toBe(true)

  slide.release(0.002)
  slide.aim(1)
  expect(slide.moving()).toBe(true)

  play(slide)
  expect(slide.moving()).toBe(false)
  expect(slide.at()).toBe(1)
  expect(settledAt).toBe(1)

  slide.hold(0.5)
  expect(slide.moving()).toBe(true)
  slide.place(0)
  expect(slide.moving()).toBe(false)
  expect(slide.at()).toBe(0)
})

test('a zero-velocity settle tracks the ease curve so catching mid-slide does not jump ahead', () => {
  const closing = new Slide(1)
  closing.aim(0)
  for (let frame = 0; frame < 7; frame++) tick()
  expect(closing.at()).toBeLessThan(0.5)
  play(closing)

  const opening = new Slide(0)
  opening.hold(0.6)
  opening.aim(1)
  opening.release(0)
  for (let frame = 0; frame < 4; frame++) tick()
  expect(opening.at()).toBeLessThan(0.85)
  play(opening)
})
