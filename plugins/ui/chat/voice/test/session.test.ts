import { afterEach, beforeEach, expect, jest, test } from 'bun:test'
import type { ComposerView } from '@sand/composer/contract'
import { session } from '../src/web/session'
import type { Recording } from '../src/web/recorder'
import { previewOf, Segments } from '../src/web/segments'
import { pcmOf } from '../src/runtime/local/wav'
import { sampleRate } from '../src/audio'

beforeEach(() => jest.useFakeTimers())
afterEach(() => jest.useRealTimers())

const draft = () => {
  const words: string[] = []
  let current = true
  let prepare: (() => Promise<boolean>) | undefined
  const committed: string[] = []
  const sent = new EventTarget()
  const here: ComposerView = {
    onSend(handler, signal) {
      sent.addEventListener('send', handler, { signal })
    },
    beforeSend(handler, signal) {
      prepare = handler
      signal.addEventListener('abort', () => { prepare = undefined })
    },
    restore() {},
    async beginDictation() {
      return {
        update(text) {
          if (current) words.push(text)
          return current
        },
        commit(text) {
          if (current) {
            committed.push(text)
            words.push(text)
          }
          return current
        },
        release() {},
        cancel: () => words.splice(0),
      }
    },
  }
  const send = async () => {
    if (prepare && !await prepare()) return
    sent.dispatchEvent(new Event('send'))
    return committed.join(' ')
  }
  return { here, words, send, committed, switch: () => (current = !current) }
}

test.each(['timeout', 'failure', 'retry'])('Send uses the visible draft on %s and detaches late callbacks', async kind => {
  const field = draft()
  field.committed.push('Visible draft')
  const delayed = Promise.withResolvers<string>()
  const requested = Promise.withResolvers<void>()
  let calls = 0
  let stopped = 0
  const voice = session({
    capture: async () => ({ ...recording, finish: async () => { stopped++; return clip } }),
    warn() {},
    model: { warm: async () => {}, async transcribe() {
      calls++
      requested.resolve()
      if (kind !== 'timeout') throw new Error('Offline')
      return delayed.promise
    } },
  })
  await voice.start(field.here, 'cloud')
  if (kind === 'retry') {
    await voice.finish()
    expect(voice.phase.get()).toBe('retry')
  }
  const sending = field.send()
  expect(stopped).toBe(1)
  await requested.promise
  if (kind === 'timeout') jest.advanceTimersByTime(9000)
  expect(await sending).toBe('Visible draft')
  expect(voice.phase.get()).toBe('idle')
  expect(calls).toBe(1)
  field.committed.length = 0
  delayed.resolve('Stale words')
  await delayed.promise
  await Promise.resolve()
  expect(await field.send()).toBe('')
})

test('discard resets immediately during permission and while waiting for recognition', async () => {
  const field = draft()
  const permission = Promise.withResolvers<Recording>()
  const delayed = Promise.withResolvers<string>()
  const voice = session({
    capture: () => permission.promise, warn() {},
    model: { warm: async () => {}, transcribe: () => delayed.promise },
  })
  const starting = voice.start(field.here, 'local')
  await Promise.resolve()
  voice.discard()
  expect(voice.phase.get()).toBe('idle')
  permission.resolve(recording)
  await starting
  await voice.start(field.here, 'cloud')
  const finishing = voice.finish()
  await Promise.resolve()
  voice.discard()
  expect(voice.phase.get()).toBe('idle')
  delayed.resolve('Stale')
  await finishing
  expect(field.words).toEqual([])
})

test('a failed background pass warns once and bounds the backlog until explicit retry', async () => {
  const field = draft()
  let roll!: () => void
  let calls = 0
  const warning = Promise.withResolvers<void>()
  const voice = session({
    capture: async input => { roll = () => input.roll(clip, false); return recording },
    warn: () => warning.resolve(),
    model: { warm: async () => {}, async transcribe() {
      if (++calls === 1) throw new Error('Unauthorized')
      return 'Recovered'
    } },
  })
  await voice.start(field.here, 'cloud')
  roll()
  await warning.promise
  expect(voice.phase.get()).toBe('recording')
  roll(); roll(); roll()
  await voice.finish()
  expect(voice.phase.get()).toBe('retry')
  expect(calls).toBe(1)
  await voice.finish()
  expect(field.committed).toHaveLength(5)
})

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
  await field.send()
  expect(voice.phase.get()).toBe('idle')
  live = true
  permission.resolve({ ...recording, cancel: () => { live = false } })
  await starting
  expect(live).toBe(false)
  expect(voice.phase.get()).toBe('idle')
})

test('Send joins an in-flight stop instead of sending a partial draft', async () => {
  const field = draft()
  const pending = Promise.withResolvers<string>()
  const voice = session({
    capture: async () => recording,
    warn: title => { throw new Error(title) },
    model: {
      warm: async () => {},
      transcribe: (_audio, _destination, partial) => partial ? Promise.resolve('Visible words') : pending.promise,
    },
  })
  await voice.start(field.here, 'local')
  jest.advanceTimersByTime(800)
  await Promise.resolve()
  const stopping = voice.finish()
  const sending = field.send()
  expect(voice.phase.get()).toBe('transcribing')
  pending.resolve('Visible words and the last sentence.')
  await stopping
  expect(await sending).toBe('Visible words and the last sentence.')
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

test.each(['error', 'empty', 'flush'])('Stop preserves the live draft after a failed final pass: %s', async result => {
  const { here, committed } = draft()
  let stops = 0
  const clip = new Blob(['audio'])
  const voice = session({
    warn() {},
    capture: async () => ({
      preview: () => ({ audio: clip, end: 1, sealed: false }),
      async finish() {
        stops++
        if (result === 'flush') throw new Error('Audio device closed')
        return clip
      },
      cancel() {},
    }),
    model: {
      warm: async () => {},
      async transcribe(_audio, _destination, preview) {
        if (preview) return 'Keep these words'
        if (result === 'error') throw new Error('Lost connection')
        return ''
      },
    },
  })
  await voice.start(here, 'local')
  jest.advanceTimersByTime(800)
  await Promise.resolve()
  await Promise.all([voice.finish(), voice.finish()])
  expect(stops).toBe(1)
  expect(committed).toEqual(['Keep these words'])
  expect(voice.phase.get()).toBe('idle')
})

test('stopping before the first sample leaves the draft alone and the microphone ready', async () => {
  const { here, words } = draft()
  const warnings: string[] = []
  const voice = session({
    capture: async () => ({ ...recording, finish: async () => undefined }),
    warn: message => warnings.push(message),
    model: { warm: async () => {}, transcribe: async () => 'Unexpected words' },
  })
  await voice.start(here, 'local')
  await voice.finish()
  expect(voice.phase.get()).toBe('idle')
  expect(words).toEqual([])
  expect(warnings).toEqual([])
})

test.each(['stop', 'send'])('continuous recording through the old cutoff commits in order on %s mid-rollover', async action => {
  const field = draft()
  const warnings: string[] = []
  const paused = Promise.withResolvers<string>()
  let captures = 0
  let releases = 0
  let pass = 0
  let segments: Segments | undefined
  const voice = session({
    capture: async ({ roll }) => {
      captures++
      const buffer = new Segments(roll)
      segments = buffer
      return { preview: from => buffer.preview(from), finish: async () => buffer.finish(), cancel: () => { releases++ } }
    },
    warn: title => warnings.push(title),
    model: {
      warm: async () => {},
      async transcribe(audio) {
        expect(audio.size).toBeLessThan(25 * sampleRate * 2)
        pass++
        if (pass === 14) return paused.promise
        return pass === 1 ? 'Start word 1' : 'Word ' + (pass - 1) + ', word ' + pass
      },
    },
  })
  await voice.start(field.here, 'cloud')
  const second = new Float32Array(sampleRate).fill(0.1)
  for (let n = 0; n < 329; n++) {
    segments!.append(second)
    jest.advanceTimersByTime(1000)
    await Promise.resolve()
  }
  expect(field.committed).toHaveLength(13)
  expect(voice.phase.get()).toBe('recording')
  expect(captures).toBe(1)
  expect(releases).toBe(0)
  const done = action === 'stop' ? voice.finish() : field.send()
  expect(voice.phase.get()).toBe('transcribing')
  paused.resolve('Word 13, word 14')
  const result = await done
  const expected = 'Start ' + Array.from({ length: 15 }, (_, index) => 'word ' + (index + 1)).join(' ')
  expect(field.committed.join(' ')).toBe(expected)
  if (action === 'send') expect(result).toBe(expected)
  expect(releases).toBe(1)
  expect(warnings).toEqual([])
  expect(voice.phase.get()).toBe('idle')
})
