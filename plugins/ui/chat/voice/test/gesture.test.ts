import { expect, test } from 'bun:test'
import { gesture } from '../src/web/gesture'

function pointer(type: string, timeStamp: number, pointerId = 1) {
  const event = new Event(type)
  Object.defineProperty(event, 'timeStamp', { value: timeStamp })
  return Object.assign(event, { pointerId, isPrimary: true, button: 0 })
}

test('a tap toggles once even if the WebView has already released the pointer', () => {
  const button = Object.assign(new EventTarget(), {
    setPointerCapture() { throw new DOMException('Pointer is gone', 'NotFoundError') },
  })
  let recording = false
  const unmount = gesture({
    ready: () => !recording,
    recordingSince: () => undefined,
    press: () => { recording = !recording },
    finish: () => { recording = false },
  })(button)
  try {
    button.dispatchEvent(pointer('pointerdown', 0))
    button.dispatchEvent(pointer('pointerup', 100))
    button.dispatchEvent(Object.assign(new Event('click'), { detail: 1 }))
    expect(recording).toBe(true)
  } finally {
    unmount()
  }
})

test.each([undefined, 50, 600])('a hold ends only after sustained recording, live for %p ms', duration => {
  const button = Object.assign(new EventTarget(), { setPointerCapture() {} })
  let phase = 'idle'
  const unmount = gesture({
    ready: () => phase === 'idle',
    recordingSince: () => duration === undefined ? undefined : Date.now() - duration,
    press: () => { phase = duration === undefined ? 'starting' : 'recording' },
    finish: () => { phase = 'finished' },
  })(button)
  try {
    button.dispatchEvent(pointer('pointerdown', 0))
    button.dispatchEvent(pointer('pointerup', 1000))
    button.dispatchEvent(Object.assign(new Event('click'), { detail: 1 }))
    expect(phase === 'finished').toBe(duration === 600)
  } finally {
    unmount()
  }
})

test.each(['pointercancel', 'lostpointercapture'])('%s clears the hold without ending dictation or suppressing the next menu', type => {
  const button = Object.assign(new EventTarget(), { setPointerCapture() {} })
  const menu = () => button.dispatchEvent(new Event('contextmenu', { cancelable: true }))
  let state = 'idle'
  const controls = {
    ready: () => state === 'idle',
    recordingSince: () => state === 'recording' ? 0 : undefined,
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
