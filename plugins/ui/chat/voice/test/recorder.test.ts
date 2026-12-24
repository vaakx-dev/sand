import { expect, jest, test } from 'bun:test'
import { sampleRate } from '../src/audio'
import { record } from '../src/web/recorder'
import { resampler } from '../src/web/resample'

function rms(samples: Float32Array) {
  return Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length)
}

function replace(target: object, key: string, value: unknown) {
  const original = Object.getOwnPropertyDescriptor(target, key)
  Object.defineProperty(target, key, { value, configurable: true })
  return () => original ? Object.defineProperty(target, key, original) : Reflect.deleteProperty(target, key)
}

test.each(['RangeError', 'NotSupportedError', 'timeout', 'interrupted'])('capture startup and cleanup: %s', async mode => {
  jest.useFakeTimers()
  let closed = 0
  let released = 0
  let disconnected = 0
  let buffer = 0
  const track = Object.assign(new EventTarget(), { muted: true, stop() { released++ } })
  const resumed = Promise.withResolvers<void>()
  const stream = { getAudioTracks: () => [track], getTracks: () => [track] }
  const port = new MessageChannel()
  const node = { port: port.port1, onprocessorerror: () => {}, disconnect() { disconnected++ } }
  const resetDevices = replace(navigator, 'mediaDevices', { getUserMedia: async () => stream })
  const resetNode = replace(globalThis, 'AudioWorkletNode', class { constructor() { return node } })
  const resetContext = replace(globalThis, 'AudioContext', class {
    sampleRate = 48000
    audioWorklet = { addModule() { if (mode !== 'interrupted') throw new Error('Unavailable') } }
    constructor(options?: AudioContextOptions) {
      if (options) throw mode === 'NotSupportedError' ? new DOMException('Unsupported', mode) : new RangeError()
    }
    createMediaStreamSource() { return { connect: () => ({ connect() {} }) } }
    createScriptProcessor(size: number) { buffer = size; return { disconnect() { disconnected++ } } }
    resume() {
      resumed.resolve()
      if (mode === 'timeout' || mode === 'interrupted') return new Promise(() => {})
    }
    close() { closed++ }
  })
  try {
    const taking = record({ signal: new AbortController().signal, append() {}, level() {}, interrupted() { throw new Error('Unexpected interrupt') } })
    await resumed.promise
    track.muted = false
    track.dispatchEvent(new Event('unmute'))
    if (mode === 'interrupted') node.onprocessorerror()
    if (mode === 'timeout') jest.advanceTimersByTime(2000)
    if (mode === 'timeout' || mode === 'interrupted') await expect(taking).rejects.toThrow('did not start')
    else {
      const take = await taking
      expect(buffer).toBe(2048)
      take.cancel()
      take.cancel()
    }
    expect([closed, released, disconnected]).toEqual([1, 1, 1])
    expect(port.port1.onmessage).toBeNull()
  } finally {
    resetDevices()
    resetNode()
    resetContext()
    port.port1.close()
    port.port2.close()
    jest.useRealTimers()
  }
})

test('mute, device loss and processor failures drain queued PCM once before releasing the mic', async () => {
  for (const reason of ['mute', 'unmute', 'ended', 'error', 'stop', 'cancel']) {
    let releases = 0
    const track = Object.assign(new EventTarget(), { muted: false, stop: () => releases++ })
    const stream = { getAudioTracks: () => [track], getTracks: () => [track] }
    const port = new MessageChannel()
    port.port2.onmessage = () => {
      port.port2.postMessage(new Float32Array(128).fill(0.75))
      port.port2.postMessage(null)
    }
    const node = new EventTarget()
    const resetDevices = replace(navigator, 'mediaDevices', { getUserMedia: async () => stream })
    const resetContext = replace(globalThis, 'AudioContext', class {
      sampleRate = sampleRate
      audioWorklet = { addModule() {} }
      createMediaStreamSource() { return { connect: () => ({ connect() {} }) } }
      resume() {}
      close() {}
    })
    const resetNode = replace(globalThis, 'AudioWorkletNode', class {
      constructor() {
        return Object.assign(node, { port: port.port1, disconnect() {} })
      }
    })
    try {
      const warnings: string[] = []
      const audio: number[] = []
      const take = await record({ signal: new AbortController().signal, append: samples => audio.push(...samples), level() {}, interrupted: message => warnings.push(message) })
      if (reason === 'cancel') take.cancel()
      else {
        if (reason === 'error') Reflect.get(node, 'onprocessorerror')()
        if (reason === 'ended') track.dispatchEvent(new Event(reason))
        if (reason === 'mute' || reason === 'unmute') {
          jest.useFakeTimers()
          track.muted = true
          track.dispatchEvent(new Event('mute'))
          jest.advanceTimersByTime(1000)
          expect(warnings).toEqual([])
          if (reason === 'unmute') {
            track.muted = false
            track.dispatchEvent(new Event('unmute'))
          }
          jest.advanceTimersByTime(1000)
          jest.useRealTimers()
        }
        const finishing = take.finish()
        track.dispatchEvent(new Event('ended'))
        expect(take.finish()).toBe(finishing)
        await finishing
        expect(audio.filter(sample => sample > 0.7)).toHaveLength(128)
        expect(audio).toHaveLength(128)
      }
      take.cancel()
      expect(releases).toBe(1)
      expect(warnings).toHaveLength(reason === 'cancel' || reason === 'stop' || reason === 'unmute' ? 0 : 1)
    } finally {
      jest.useRealTimers()
      port.port1.close()
      port.port2.close()
      resetDevices()
      resetNode()
      resetContext()
    }
  }
})

test('recorder requests speech-safe constraints and auto-resumes a suspended AudioContext', async () => {
  let constraints: MediaStreamConstraints | undefined
  let resumes = 0
  let currentContext: { state: AudioContextState } | undefined
  const track = Object.assign(new EventTarget(), { muted: false, stop() {} })
  const stream = { getAudioTracks: () => [track], getTracks: () => [track] }
  const port = new MessageChannel()
  port.port2.onmessage = () => port.port2.postMessage(null)
  const node = Object.assign(new EventTarget(), { port: port.port1, disconnect() {} })
  const contextEvents = new EventTarget()
  const resetDevices = replace(navigator, 'mediaDevices', {
    getUserMedia: async (options: MediaStreamConstraints) => {
      constraints = options
      return stream
    },
  })
  const resetNode = replace(globalThis, 'AudioWorkletNode', class { constructor() { return node } })
  const resetContext = replace(globalThis, 'AudioContext', class {
    sampleRate = sampleRate
    state: AudioContextState = 'running'
    audioWorklet = { addModule() {} }
    addEventListener = contextEvents.addEventListener.bind(contextEvents)
    removeEventListener = contextEvents.removeEventListener.bind(contextEvents)
    constructor() {
      currentContext = this
    }
    createMediaStreamSource() { return { connect: () => ({ connect() {} }) } }
    resume() {
      resumes++
      this.state = 'running'
      return Promise.resolve()
    }
    close() {}
  })
  try {
    const take = await record({ signal: new AbortController().signal, append() {}, level() {}, interrupted() { throw new Error('Unexpected interrupt') } })
    expect(constraints).toEqual({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: false, autoGainControl: true } })
    expect(resumes).toBe(1)
    currentContext!.state = 'suspended'
    contextEvents.dispatchEvent(new Event('statechange'))
    expect(resumes).toBe(2)
    expect<AudioContextState>(currentContext!.state).toBe('running')
    take.cancel()
  } finally {
    port.port1.close()
    port.port2.close()
    resetDevices()
    resetNode()
    resetContext()
  }
})

test.each([44100, 48000])('native %i Hz capture preserves speech across callbacks and filters frequencies above Nyquist', rate => {
  const samples = Float32Array.from({ length: rate }, (_, index) => {
    const frequency = index < rate / 2 ? 1000 : 11000
    return Math.sin(2 * Math.PI * index * frequency / rate)
  })
  const output: number[] = []
  const converter = resampler(rate, block => output.push(...block))
  for (let at = 0; at < samples.length; at += 128) converter.feed(samples.subarray(at, at + 128))
  converter.flush()
  expect(output).toHaveLength(sampleRate)
  const pcm = Float32Array.from(output)
  const speech = pcm.subarray(100, 7900)
  expect(rms(speech)).toBeCloseTo(Math.SQRT1_2, 2)
  expect(rms(pcm.subarray(8100, 15900))).toBeLessThan(0.001)
  expect(speech.every((sample, i) => Math.abs(sample - Math.sin(2 * Math.PI * (i + 100) / 16)) < 0.01)).toBe(true)
})
