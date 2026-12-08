import type { Swipe } from '@sand/ui-shell/contract'
import { collectScope, onRaf } from '@vaakx-dev/vrui'

const idleMs = 80

export interface Drag {
  move(x: number, time: number): void
  end(time: number): void
}

const nextFrame = (frame: () => void) => collectScope(() => onRaf(frame)).value

export const follow = (swipe: Swipe, startX: number, startTime: number): Drag => {
  let lastX = startX
  let lastTime = startTime
  let speed = 0
  let pending: number | undefined
  let stopFrame: (() => void) | undefined

  const flush = () => {
    stopFrame = undefined
    if (pending === undefined) return
    const delta = pending
    pending = undefined
    swipe.move(delta)
  }

  return {
    move(x, time) {
      const elapsed = Math.max(time - lastTime, 1)
      speed = 0.8 * speed + (0.2 * (x - lastX)) / elapsed
      lastX = x
      lastTime = time
      pending = x - startX
      if (!stopFrame) stopFrame = nextFrame(flush)
    },
    end(time) {
      stopFrame?.()
      flush()
      swipe.end(time - lastTime > idleMs ? 0 : speed)
    },
  }
}
