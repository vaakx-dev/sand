import { expect, test } from 'bun:test'
import { type AndroidApp, type AppMessage, type AppReply, appReplyOf } from '@sand/devices-contract'
import { record } from '../src/web/recorder'

function microphone() {
  const sent: AppMessage[] = []
  const frames: Float32Array[] = []
  const levels: number[] = []
  const errors: string[] = []
  let listener: ((reply: AppReply) => void) | undefined
  const app: AndroidApp = {
    routes: [], voice: true,
    send(message) { sent.push(message) },
    on(fn) { listener = fn; return () => { listener = undefined } },
    onBack: () => () => {},
  }
  const controller = new AbortController()
  const start = record({
    signal: controller.signal,
    append(samples) { frames.push(samples) },
    level(value) { levels.push(value) },
    interrupted(reason) { errors.push(reason) },
  }, app)
  const request = sent[0]!
  if (request.kind !== 'voice-start') throw new Error('No start request')
  const reply = (kind: string, data = {}) => {
    const message = appReplyOf({ kind, id: request.id, ...data })
    if (!message) throw new Error('Invalid reply')
    listener?.(message)
  }
  return { start, reply, controller, sent, frames, errors, levels, listening: () => Boolean(listener) }
}

test('native stop drains all signed PCM including a short tail and ignores other takes', async () => {
  const mic = microphone()
  mic.reply('voice-ready')
  const recording = await mic.start
  mic.reply('voice-frame', { id: 'old', pcm: 'AAA=' })
  mic.reply('voice-frame', { pcm: 'AID/fw==' })
  const finished = recording.finish()
  mic.reply('voice-frame', { pcm: 'AQA=' })
  mic.reply('voice-stopped')
  await finished
  recording.cancel()
  expect(mic.frames).toEqual([Float32Array.of(-1, 32767 / 32768), Float32Array.of(1 / 32768)])
  expect(mic.levels).toEqual([1, 8 / 32768])
  expect(mic.sent.map(message => message.kind)).toEqual(['voice-start', 'voice-stop'])
  expect(mic.listening()).toBe(false)
})

test('abort during permission prompt cancels once and releases the listener', async () => {
  const mic = microphone()
  mic.controller.abort()
  await expect(mic.start).rejects.toThrow()
  expect(mic.sent.map(message => message.kind)).toEqual(['voice-start', 'voice-cancel'])
  expect(mic.listening()).toBe(false)
})

test('permission denial rejects startup and device failure interrupts a live take', async () => {
  const denied = microphone()
  denied.reply('voice-error', { reason: 'Denied' })
  await expect(denied.start).rejects.toThrow('Denied')
  const live = microphone()
  live.reply('voice-ready')
  const recording = await live.start
  live.reply('voice-error', { reason: 'Disconnected' })
  await recording.finish()
  expect(live.errors).toEqual(['Disconnected'])
  expect(live.listening()).toBe(false)
})
