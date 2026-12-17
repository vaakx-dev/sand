import { expect, jest, test } from 'bun:test'
import { sampleRate } from '../src/audio'
import { pcmOf } from '../src/runtime/local/wav'
import { record } from '../src/web/recorder'
import { resampler } from '../src/web/resample'
import { rms, Segments } from '../src/web/segments'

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
    const taking = record({ signal: new AbortController().signal, roll() {}, level() {}, interrupted() { throw new Error('Unexpected interrupt') } })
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

test('a noisy pause after sustained speech rolls without overlap', () => {
  const cuts: boolean[] = []
  const segments = new Segments((_clip, overlap) => cuts.push(overlap))
  segments.append(new Float32Array(sampleRate * 19).fill(0.12))
  segments.append(new Float32Array(sampleRate / 2).fill(0.015))
  expect(cuts).toEqual([false])
})

test('mute, device loss and processor failures drain queued PCM once before releasing the mic', async () => {
  for (const reason of ['mute', 'ended', 'error', 'stop', 'cancel']) {
    let releases = 0
    const track = Object.assign(new EventTarget(), { stop: () => releases++ })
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
      const take = await record({ signal: new AbortController().signal, roll() {}, level() {}, interrupted: message => warnings.push(message) })
      if (reason === 'cancel') take.cancel()
      else {
        if (reason === 'error') Reflect.get(node, 'onprocessorerror')()
        if (reason === 'mute' || reason === 'ended') track.dispatchEvent(new Event(reason))
        const finishing = take.finish()
        track.dispatchEvent(new Event('ended'))
        expect(take.finish()).toBe(finishing)
        const audio = pcmOf(await (await finishing)!.bytes())
        expect(audio.filter(sample => sample > 0.7)).toHaveLength(128)
        expect(audio[0]).toBe(0)
        expect(audio.at(-1)).toBe(0)
      }
      take.cancel()
      expect(releases).toBe(1)
      expect(warnings).toHaveLength(reason === 'cancel' || reason === 'stop' ? 0 : 1)
    } finally {
      port.port1.close()
      port.port2.close()
      resetDevices()
      resetNode()
      resetContext()
    }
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

test('a pause keeps every speech sample once, protects both word edges and skips a silent tail', async () => {
  const clips: Blob[] = []
  const segments = new Segments(clip => { if (clip) clips.push(clip) })
  segments.append(new Float32Array(sampleRate * 19).fill(0.25))
  segments.append(new Float32Array(sampleRate / 2))
  expect(segments.finish()).toBeUndefined()
  expect(clips).toHaveLength(1)
  const first = pcmOf(await clips[0]!.bytes())
  expect(first.filter(sample => sample > 0)).toHaveLength(sampleRate * 19)
  expect(first[0]).toBe(0)
  expect(first.at(-1)).toBe(0)
  segments.append(new Float32Array(1200).fill(-0.5))
  const tail = pcmOf(await segments.finish()!.bytes())
  expect(tail.filter(sample => sample < 0)).toHaveLength(1200)
  expect(tail.some(sample => sample > 0)).toBe(false)
})

test('continuous speech retains only the boundary for the next clip, never an overlap-only upload', async () => {
  const clips: Blob[] = []
  const segments = new Segments(clip => { if (clip) clips.push(clip) })
  segments.append(new Float32Array(sampleRate * 24).fill(0.3))
  expect(segments.finish()).toBeUndefined()
  segments.append(new Float32Array(sampleRate).fill(-0.3))
  const tail = pcmOf(await segments.finish()!.bytes())
  expect(tail.filter(value => value > 0)).toHaveLength(sampleRate * 0.8)
  expect(tail.filter(value => value < 0)).toHaveLength(sampleRate)
  expect(clips).toHaveLength(1)
})
