import { afterEach, beforeEach, expect, jest, test } from 'bun:test'
import type { ComposerView } from '@sand/composer/contract'
import { IDBFactory } from 'fake-indexeddb'
import { clips } from '../src/web/clips'
import { session } from '../src/web/session'
import type { Recording } from '../src/web/recorder'
import type { PartialText } from '../src/contract'

beforeEach(() => jest.useFakeTimers())
afterEach(() => jest.useRealTimers())

const draft = () => {
  const words: string[] = []
  let current = true
  let prepare: (() => Promise<boolean>) | undefined
  const committed: string[] = []
  const sent = new EventTarget()
  const here: ComposerView = {
    conversation: () => current ? 'original' : 'other',
    text: () => committed.join(' '),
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

const recording = { async finish() {}, cancel() {} }

test('Send waits for a slow stop and commits each final segment exactly once', async () => {
  const field = draft()
  const final = Promise.withResolvers<string[]>()
  let publish: (result: PartialText) => void = () => {}
  let stops = 0
  const voice = session({
    capture: async () => recording,
    warn: title => { throw new Error(title) },
    model: { stream({ partial }) {
      publish = partial
      return { append() {}, finish() { stops++; return final.promise } }
    } },
  })
  await voice.start(field.here, 'local')
  publish({ id: 'take', index: 0, committed: true, text: 'Meet at noon.' })
  publish({ id: 'take', index: 1, committed: false, text: 'Bring' })
  const stop = voice.finish()
  const sent = field.send()
  await Promise.resolve()
  jest.advanceTimersByTime(10000)
  expect(voice.phase.get()).toBe('transcribing')
  final.resolve(['Meet at noon.', 'Bring a notebook.'])
  expect(await stop).toBe(true)
  expect(await sent).toBe('Meet at noon. Bring a notebook.')
  expect(stops).toBe(1)
  publish({ id: 'take', index: 2, committed: true, text: 'Late words' })
  expect(field.committed).toHaveLength(2)
})

test('a failed Send does not submit a preview, and retry restores the original draft without another recognition', async () => {
  const field = draft()
  let attempts = 0
  const voice = session({
    capture: async () => recording, warn() {},
    model: { stream: () => ({ append() {}, async finish() {
      if (!attempts++) throw new Error('Offline')
      return ['Final words']
    } }) },
  })
  await voice.start(field.here, 'cloud')
  expect(await field.send()).toBeUndefined()
  expect(voice.phase.get()).toBe('retry')
  field.switch()
  expect(await voice.finish()).toBe(false)
  field.switch()
  expect(await field.send()).toBe('Final words')
  expect(attempts).toBe(2)
})

test.each(['original', undefined])('a disconnect in draft %s warns, retries the original audio and consumes it after commit', async conversation => {
  jest.useRealTimers()
  const field = draft()
  field.here.conversation = () => conversation
  const warnings: (string | undefined)[] = []
  const storage = clips(new IDBFactory())
  const samples = new Float32Array([0.1, -0.15, 0.25])
  const attempts: number[][] = []
  const voice = session({
    storage, warn: (_, detail) => warnings.push(detail),
    capture: async ({ append }) => {
      append(samples)
      return recording
    },
    model: { stream() {
      const sent: number[] = []
      attempts.push(sent)
      return {
        append(chunk) { sent.push(...chunk) },
        async finish() {
          if (attempts.length === 1) throw new Error('Disconnected')
          return ['Final words']
        },
      }
    } },
  })
  await voice.start(field.here, 'local')
  expect(await voice.finish()).toBe(false)
  expect(warnings).toEqual(['Disconnected'])
  expect(voice.phase.get()).toBe('retry')
  expect(await storage.scan()).toHaveLength(1)
  expect(await voice.finish()).toBe(true)
  expect(attempts).toEqual([[...samples], [...samples]])
  expect(field.committed).toEqual(['Final words'])
  expect(await storage.scan()).toEqual([])
  voice.dispose()
})

test('releasing during permission startup leaves the microphone live until the next stop', async () => {
  const field = draft()
  const permission = Promise.withResolvers<Recording>()
  const voice = session({
    capture: () => permission.promise, warn() {},
    model: { stream: () => ({ append() {}, async finish() { return ['New words'] } }) },
  })
  const start = voice.start(field.here, 'local')
  await Promise.resolve()
  await voice.finish()
  permission.resolve(recording)
  await start
  expect(voice.phase.get()).toBe('recording')
  await voice.finish()
  expect(field.committed).toEqual(['New words'])
})

test.each([{ result: [] }, { result: [''] }, { result: ['   '] }])('silent audio warns without changing the draft: %j', async ({ result }) => {
  const field = draft()
  const warnings: string[] = []
  const voice = session({
    capture: async ({ append }) => {
      append(new Float32Array(16_000))
      return recording
    },
    warn: title => warnings.push(title),
    model: { stream: () => ({ append() {}, async finish() { return [...result] } }) },
  })
  await voice.start(field.here, 'local')
  await voice.finish()
  expect(field.committed).toEqual([])
  expect(voice.phase.get()).toBe('idle')
  expect(warnings).toHaveLength(1)
})

test.each(['send', 'discard'])('%s while permission is pending releases the microphone when it opens', async action => {
  const field = draft()
  const permission = Promise.withResolvers<Recording>()
  let released = false
  const voice = session({
    capture: () => permission.promise, warn() {},
    model: { stream: () => ({ append() {}, async finish() { return [] } }) },
  })
  const start = voice.start(field.here, 'local')
  await Promise.resolve()
  if (action === 'send') await field.send()
  else voice.discard()
  permission.resolve({ ...recording, cancel: () => { released = true } })
  await start
  expect(released).toBe(true)
  expect(voice.phase.get()).toBe('idle')
})

test('a hung final pass blocks Send and cannot insert late words', async () => {
  const field = draft()
  const delayed = Promise.withResolvers<string[]>()
  const voice = session({ capture: async () => recording, warn() {}, model: { stream: () => ({ append() {}, finish: () => delayed.promise }) } })
  await voice.start(field.here, 'local')
  const result = field.send()
  await Promise.resolve()
  jest.advanceTimersByTime(180000)
  expect(await result).toBeUndefined()
  delayed.resolve(['Late words'])
  await delayed.promise
  expect(field.committed).toEqual([])
  expect(voice.phase.get()).toBe('idle')
})

test('a mid-recording stream failure keeps the microphone live and replays full audio on Stop', async () => {
  jest.useRealTimers()
  const field = draft()
  const samples = new Float32Array([0.2, -0.2, 0.3])
  let failLive: ((reason: string) => void) | undefined
  let appendCapture: ((pcm: Float32Array) => void) | undefined
  const replayed: number[][] = []
  let attempts = 0
  const voice = session({
    warn() {},
    capture: async ({ append }) => {
      appendCapture = append
      return recording
    },
    model: {
      stream({ failed }) {
        const attempt = ++attempts
        const received: number[] = []
        replayed.push(received)
        if (attempt === 1) failLive = failed
        return {
          append(chunk) { received.push(...chunk) },
          async finish() { return ['Full replayed utterance.'] },
        }
      },
    },
  })
  await voice.start(field.here, 'local')
  appendCapture?.(samples.subarray(0, 1))
  failLive?.('Connection dropped')
  expect(voice.phase.get()).toBe('recording')
  appendCapture?.(samples.subarray(1))
  expect(await voice.finish()).toBe(true)
  expect(field.committed).toEqual(['Full replayed utterance.'])
  expect(replayed[1]).toEqual([...samples])
})
