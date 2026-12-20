import { expect, test } from 'bun:test'
import { gesture } from '../src/web/gesture'

function pointer(type: string, timeStamp: number, pointerId = 1) {
  const event = new Event(type)
  Object.defineProperty(event, 'timeStamp', { value: timeStamp })
  return Object.assign(event, { pointerId, isPrimary: true, button: 0 })
}

test.each(['pointercancel', 'lostpointercapture'])('%s clears the hold without ending dictation or suppressing the next menu', type => {
  const button = Object.assign(new EventTarget(), { setPointerCapture() {} })
  const menu = () => button.dispatchEvent(new Event('contextmenu', { cancelable: true }))
  let state = 'idle'
  const controls = {
    ready: () => state === 'idle',
    press: () => { state = state === 'idle' ? 'starting' : 'finished' },
    finish: () => { state = 'finished' },
    discard: () => { state = 'discarded' },
  }
  const unmount = gesture(controls)(button)
  try {
    for (const elapsed of [50, 600]) {
      state = 'idle'
      button.dispatchEvent(pointer('pointerdown', 0))
      if (elapsed >= 300) state = 'recording'
      button.dispatchEvent(pointer(type, elapsed, 2))
      expect(menu()).toBe(false)
      button.dispatchEvent(pointer(type, elapsed))
      expect(menu()).toBe(true)
      button.dispatchEvent(pointer('pointerup', 700))
      expect(state).toBe(elapsed < 300 ? 'starting' : 'recording')
      state = 'recording'
      button.dispatchEvent(pointer('pointerdown', 800))
      button.dispatchEvent(pointer('pointerup', 850))
      button.dispatchEvent(Object.assign(new Event('click'), { detail: 1 }))
      expect(state).toBe('finished')
    }
  } finally {
    unmount()
  }
})
