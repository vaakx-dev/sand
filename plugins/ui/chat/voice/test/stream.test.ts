import { expect, test } from 'bun:test'
import { chunkSamples, maxChunkSamples, sampleRate } from '../src/audio'
import { voiceChunk, voiceFinish, voiceStart } from '../src/contract'
import { activeSpeechRms, hasSpeech, normalizeSpeech } from '../src/runtime/normalize'
import { Segments, WINDOW_MAX, WINDOW_SEEK, type AudioWindow } from '../src/runtime/segments'
import { stitch } from '../src/runtime/stitch'
import { Stream } from '../src/runtime/stream'
import { stream as webStream } from '../src/web/stream'

test('mid-sentence pauses under 22s stay in one utterance without over-slicing', () => {
  const segments = new Segments()
  const samples = new Int16Array(18 * sampleRate)
  for (let i = 0; i < samples.length; i++) samples[i] = 3000 + (i % 4000)
  samples.fill(0, 3 * sampleRate, Math.round(3.4 * sampleRate))
  samples.fill(0, 7 * sampleRate, Math.round(7.8 * sampleRate))
  samples.fill(0, 12 * sampleRate, Math.round(13.2 * sampleRate))

  const windows: AudioWindow[] = []
  for (let i = 0; i < samples.length; i += chunkSamples) {
    segments.append(samples.subarray(i, i + chunkSamples), window => windows.push(window))
  }
  expect(windows).toHaveLength(0)
  segments.finish(window => windows.push(window))
  expect(windows).toHaveLength(1)
  expect(windows[0]!.pcm.length).toBe(samples.length)
  expect(windows[0]!.overlapped).toBe(false)
})

test('long continuous speech commits at natural pauses after 22s or forces overlapped windows at 30s', () => {
  const withPause = new Segments()
  const paused = Int16Array.from({ length: 28 * sampleRate }, (_, i) => 4000 + (i % 8000))
  paused.fill(0, 23 * sampleRate, 24 * sampleRate)
  const pausedWindows: AudioWindow[] = []
  for (let i = 0; i < paused.length; i += chunkSamples) {
    withPause.append(paused.subarray(i, i + chunkSamples), window => pausedWindows.push(window))
  }
  withPause.finish(window => pausedWindows.push(window))
  expect(pausedWindows.length).toBe(2)
  expect(pausedWindows[0]!.pcm.length).toBeGreaterThanOrEqual(WINDOW_SEEK)
  expect(pausedWindows[0]!.pcm.length).toBeLessThan(24 * sampleRate)
  expect(pausedWindows[1]!.overlapped).toBe(false)

  const nonStop = new Segments()
  const continuous = Int16Array.from({ length: 130 * sampleRate }, (_, i) => 4000 + (i % 10000))
  const forcedWindows: AudioWindow[] = []
  for (let i = 0; i < continuous.length; i += chunkSamples) {
    nonStop.append(continuous.subarray(i, i + chunkSamples), window => forcedWindows.push(window))
  }
  nonStop.finish(window => forcedWindows.push(window))
  expect(forcedWindows.length).toBeGreaterThanOrEqual(5)
  expect(forcedWindows[0]!.overlapped).toBe(false)
  for (let index = 1; index < forcedWindows.length; index++) {
    expect(forcedWindows[index]!.overlapped).toBe(true)
    expect(forcedWindows[index]!.pcm.length).toBeLessThanOrEqual(WINDOW_MAX)
    const overlap = Math.round(1.5 * sampleRate)
    const prev = forcedWindows[index - 1]!.pcm
    const curr = forcedWindows[index]!.pcm
    if (curr.length >= overlap) {
      expect(curr.subarray(0, overlap)).toEqual(prev.subarray(prev.length - overlap))
    }
  }
})

test('quiet speech after a loud desk tap is preserved and normalized without clipping', () => {
  const pcm = new Float32Array(3 * sampleRate)
  for (let i = 0; i < 320; i++) pcm[i] = Math.sin(i * 0.4) * 0.9
  for (let i = 640; i < pcm.length; i++) pcm[i] = Math.sin(i * 0.1) * 0.004
  expect(hasSpeech(pcm)).toBe(true)
  expect(activeSpeechRms(pcm)).toBeLessThan(0.004)
  const normalized = normalizeSpeech(pcm)
  expect(activeSpeechRms(normalized)).toBeGreaterThan(0.04)
  const maxPeak = normalized.reduce((max, value) => Math.max(max, Math.abs(value)), 0)
  expect(maxPeak).toBeLessThanOrEqual(1)
  expect(hasSpeech(new Float32Array(sampleRate))).toBe(false)
})

test('word-level boundary stitcher deduplicates overlap, repairs cut words, and smooths punctuation', () => {
  expect(stitch(
    'We need to update the voice runtime so long recordings never drop words.',
    'long recordings never drop words and always stitch cleanly at the boundary.',
    true,
  )).toBe('We need to update the voice runtime so long recordings never drop words and always stitch cleanly at the boundary.')

  expect(stitch(
    'Make sure the pipeline handles continuous recor.',
    'pipeline handles continuous recordings over two minutes.',
    true,
  )).toBe('Make sure the pipeline handles continuous recordings over two minutes.')

  expect(stitch('First complete thought.', 'Second complete thought.', false)).toBe('First complete thought. Second complete thought.')

  expect(stitch('We checked the configuration.', 'and confirmed everything works.', true)).toBe('We checked the configuration and confirmed everything works.')

  expect(stitch('Words appear smoothly in the composer.', 'The composer without ever interfering.', true)).toBe('Words appear smoothly in the composer without ever interfering.')
  expect(stitch('Slicing into a separate 2 second fragment,', 'Separate two second fragment, the runtime holds it.', true)).toBe('Slicing into a separate two second fragment, the runtime holds it.')
})

test('hybrid preview aborts cleanly on finish, ignores late previews, and retries failed final passes', async () => {
  const partials: string[] = []
  const delayed = Promise.withResolvers<string>()
  let previewAborted = false
  let attempts = 0
  const stream = new Stream({
    id: 'test', model: 'test',
    partial: ({ text }) => partials.push(text),
    preview(_, signal) {
      signal.addEventListener('abort', () => { previewAborted = true }, { once: true })
      return delayed.promise
    },
    async recognize() {
      if (!attempts++) throw new Error('Offline')
      return 'Meet at the library and bring the notebook.'
    },
  })
  let index = 0
  const bytes = new Uint8Array(new Int16Array(1600).fill(4096).buffer).toBase64()
  for (let i = 0; i < 15; i++) stream.chunk(index++, bytes)
  await Promise.resolve()
  const failed = stream.finish(index)
  expect(previewAborted).toBe(true)
  delayed.resolve('Late stale preview')
  await expect(failed).rejects.toThrow('Offline')
  expect(await stream.finish(index)).toEqual(['Meet at the library and bring the notebook.'])
  expect(partials).toEqual(['Meet at the library and bring the notebook.'])
})

test('cold-start lag across multiple long windows never aborts recording and stitches final output', async () => {
  const gate = Promise.withResolvers<void>()
  let call = 0
  const replies = [
    'Today we are testing a very long dictation that crosses multiple windows without stopping.',
    'crosses multiple windows without stopping and keeps every single word intact from start to finish.',
  ]
  const stream = new Stream({
    id: 'cold', model: 'test',
    partial() {},
    async recognize() {
      await gate.promise
      return replies[call++] ?? ''
    },
  })
  let index = 0
  const loud = new Uint8Array(new Int16Array(chunkSamples).fill(6000).buffer).toBase64()
  for (let i = 0; i < 78; i++) {
    expect(stream.chunk(index++, loud)).toBeUndefined()
  }
  const finishing = stream.finish(index)
  gate.resolve()
  expect(await finishing).toEqual([
    'Today we are testing a very long dictation that crosses multiple windows without stopping and keeps every single word intact from start to finish.',
  ])
})

test('web stream coalesces queued audio under transport latency without interrupting dictation', async () => {
  const firstChunkGate = Promise.withResolvers<void>()
  const sentChunks: { index: number; samples: number }[] = []
  let finishedChunks = -1
  let interrupted = 0
  let failed = 0
  const make = webStream({
    async call(def, input) {
      if (def === voiceStart) return undefined as never
      if (def === voiceChunk) {
        const { index, pcm } = input as { index: number; pcm: string }
        const bytes = Buffer.from(pcm, 'base64')
        sentChunks.push({ index, samples: bytes.length / 2 })
        if (index === 0) await firstChunkGate.promise
        return undefined as never
      }
      if (def === voiceFinish) {
        finishedChunks = (input as { chunks: number }).chunks
        return ['Complete transcript'] as never
      }
      return undefined as never
    },
    on: () => () => {},
  })

  const active = make({
    destination: 'local',
    signal: new AbortController().signal,
    partial() {},
    failed() { failed++ },
    interrupt() { interrupted++ },
  })

  const totalSamples = 20 * chunkSamples
  for (let i = 0; i < 20; i++) {
    active.append(new Float32Array(chunkSamples).fill(0.2))
  }
  await Promise.resolve()
  await Promise.resolve()
  expect(interrupted).toBe(0)
  expect(failed).toBe(0)
  firstChunkGate.resolve()
  expect(await active.finish()).toEqual(['Complete transcript'])
  expect(interrupted).toBe(0)
  expect(failed).toBe(0)
  expect(sentChunks.length).toBeLessThan(10)
  expect(finishedChunks).toBe(sentChunks.length)
  expect(sentChunks.every(chunk => chunk.samples <= maxChunkSamples)).toBe(true)
  expect(sentChunks.reduce((sum, chunk) => sum + chunk.samples, 0)).toBe(totalSamples)
})
