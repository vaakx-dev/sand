import { expect, test } from 'bun:test'
import { record } from '../src/web/recorder'

class Recorder extends EventTarget {
  state = 'inactive'
  start() {
    this.state = 'recording'
  }
  stop() {
    this.state = 'inactive'
    queueMicrotask(() => this.dispatchEvent(new Event('stop')))
  }
}

const replace = (target: object, key: string, value: unknown) => {
  const original = Object.getOwnPropertyDescriptor(target, key)
  Object.defineProperty(target, key, { value, configurable: true })
  return () => original ? Object.defineProperty(target, key, original) : Reflect.deleteProperty(target, key)
}

test('mute, device loss, recorder errors and unexpected stops each preserve one interrupted take', async () => {
  for (const reason of ['mute', 'ended', 'error', 'stop', 'cancel']) {
    const recorder = new Recorder()
    let released = false
    const track = Object.assign(new EventTarget(), { stop: () => (released = true) })
    const stream = { getAudioTracks: () => [track], getTracks: () => [track] }
    const resetDevices = replace(navigator, 'mediaDevices', { getUserMedia: async () => stream })
    const resetRecorder = replace(globalThis, 'MediaRecorder', class { constructor() { return recorder } })
    try {
      const warnings: string[] = []
      const take = await record({ signal: new AbortController().signal, local: true, level() {}, interrupted: message => warnings.push(message) })
      if (reason === 'cancel') take.cancel()
      else if (reason === 'stop') {
        recorder.stop()
        await Promise.resolve()
      } else (reason === 'error' ? recorder : track).dispatchEvent(new Event(reason))
      take.cancel()
      expect(recorder.state).toBe('inactive')
      expect(released).toBe(true)
      await Promise.resolve()
      expect(warnings).toHaveLength(reason === 'cancel' ? 0 : 1)
    } finally {
      resetDevices()
      resetRecorder()
    }
  }
})
