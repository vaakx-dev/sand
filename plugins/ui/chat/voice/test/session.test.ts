import { afterEach, beforeEach, expect, jest, test } from 'bun:test'
import type { ComposerView } from '@sand/composer/contract'
import { session } from '../src/web/session'
import { previewOf, type Recording } from '../src/web/recorder'
import { pcmOf } from '../src/runtime/local/wav'
import { sampleRate } from '../src/audio'

beforeEach(() => jest.useFakeTimers())
afterEach(() => jest.useRealTimers())

const draft = () => {
  const words: string[] = []
  let current = true
  const composer = new EventTarget()
  const here: ComposerView = {
    onSend: (handler, signal) => composer.addEventListener('send', handler, { signal }),
    restore() {},
    async beginDictation() {
      return {
        update(text) {
          if (current) words.push(text)
          return current
        },
        release() {},
        cancel: () => words.splice(0),
      }
    },
  }
  const send = () => {
    composer.dispatchEvent(new Event('send'))
    return words.splice(0)
  }
  return { here, words, send, switch: () => (current = !current) }
}

const clip = new Blob(['whole recording'])

const recording: Recording = {
  finish: async () => clip,
  cancel() {},
  preview: () => ({ audio: new Blob(['preview']), end: 1, sealed: false }),
}

test('permission starts once; a slow preview never queues more or supersedes the full recording', async () => {
  const permission = Promise.withResolvers<Recording>()
  const pending = Promise.withResolvers<string>()
  const { here, words } = draft()
  let started = 0
  let previews = 0
  const voice = session({
    capture: () => {
      started++
      return permission.promise
    },
    warn: title => { throw new Error(title) },
    model: {
      warm: async () => {},
      async transcribe(audio, destination, partial) {
        expect(destination).toBe('local')
        if (partial) return ++previews === 1 ? 'The first' : pending.promise
        expect(audio).toBe(clip)
        return 'The first and last words.'
      },
    },
  })
  const first = voice.start(here, 'local')
  await voice.start(here, 'local')
  expect(started).toBe(1)
  permission.resolve(recording)
  await first
  jest.advanceTimersByTime(800)
  await Promise.resolve()
  expect(words).toEqual(['The first'])
  jest.advanceTimersByTime(12_000)
  expect(previews).toBe(2)
  await voice.finish()
  pending.resolve('Stale')
  await pending.promise
  expect(words).toEqual(['The first', 'The first and last words.'])
  expect(voice.phase.get()).toBe('idle')
})

test('Send during microphone permission cancels capture as soon as it opens', async () => {
  const field = draft()
  const permission = Promise.withResolvers<Recording>()
  let live = false
  const voice = session({
    capture: () => permission.promise,
    warn: title => { throw new Error(title) },
    model: { warm: async () => {}, transcribe: async () => '' },
  })
  const starting = voice.start(field.here, 'cloud')
  await Promise.resolve()
  field.send()
  expect(voice.phase.get()).toBe('idle')
  live = true
  permission.resolve({ ...recording, cancel: () => { live = false } })
  await starting
  expect(live).toBe(false)
  expect(voice.phase.get()).toBe('idle')
})

test.each(['preview', 'final', 'failure'])('Send keeps visible words and ignores a late %s', async pass => {
  const field = draft()
  const pending = Promise.withResolvers<string>()
  const started = Promise.withResolvers<AbortSignal | undefined>()
  const warnings: string[] = []
  let recordingNow = true
  const voice = session({
    capture: async () => ({ ...recording, cancel: () => { recordingNow = false } }),
    warn: title => warnings.push(title),
    model: {
      warm: async () => {},
      transcribe(_audio, _destination, partial, signal) {
        if (partial && !field.words.length) return Promise.resolve('Visible words')
        started.resolve(signal)
        return pending.promise
      },
    },
  })
  await voice.start(field.here, 'local')
  jest.advanceTimersByTime(800)
  await Promise.resolve()
  if (pass === 'preview') jest.advanceTimersByTime(800)
  const finishing = pass === 'preview' ? undefined : voice.finish()
  const signal = await started.promise
  expect(field.send()).toEqual(['Visible words'])
  expect(recordingNow).toBe(false)
  expect(signal?.aborted).toBe(true)
  expect(voice.phase.get()).toBe('idle')
  if (pass === 'failure') pending.reject(new Error('Disconnected'))
  else pending.resolve('Too late')
  await finishing
  expect(field.words).toEqual([])
  expect(voice.phase.get()).toBe('idle')
  expect(warnings).toEqual([])
})

test('an interrupted cloud recording survives disconnect, and a late result waits for the original draft without reuploading', async () => {
  const sent: Blob[] = []
  const field = draft()
  let interrupt: (message: string) => void = () => {}
  const failed = Promise.withResolvers<void>()
  const voice = session({
    async capture({ interrupted }) {
      interrupt = interrupted
      return recording
    },
    warn: () => { if (voice.phase.get() === 'retry') failed.resolve() },
    model: {
      warm: async () => {},
      async transcribe(audio) {
        sent.push(audio)
        if (sent.length === 1) throw new Error('Disconnected')
        return 'Recovered.'
      },
    },
  })
  await voice.start(field.here, 'cloud')
  jest.advanceTimersByTime(120_000)
  expect(sent).toHaveLength(0)
  interrupt('Microphone muted')
  await failed.promise
  field.switch()
  await voice.finish()
  expect(voice.phase.get()).toBe('retry')
  expect(field.words).toEqual([])
  field.switch()
  await voice.finish()
  expect(sent).toEqual([clip, clip])
  expect(field.words).toEqual(['Recovered.'])
})

test('successive preview windows meet at a quiet gap without losing PCM samples', async () => {
  const audio = new Float32Array(11 * sampleRate).fill(0.25)
  audio.fill(0, 8 * sampleRate, 8.2 * sampleRate)
  const first = previewOf(audio, 0)!
  const last = previewOf(audio, first.end)!
  expect(first.sealed).toBe(true)
  expect(first.end).toBeGreaterThan(8 * sampleRate)
  expect(first.end).toBeLessThan(8.2 * sampleRate)
  expect(pcmOf(await first.audio.bytes()).length + pcmOf(await last.audio.bytes()).length).toBe(audio.length)
})
