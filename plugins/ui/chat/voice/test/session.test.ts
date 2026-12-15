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
  const here: ComposerView = {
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
  return { here, words, switch: () => (current = !current) }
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
