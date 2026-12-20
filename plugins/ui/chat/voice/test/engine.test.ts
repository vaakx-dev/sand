import { expect, jest, spyOn, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Engine } from '../src/runtime/local/engine'

const backend = `
export const getAvailableBackendsAsync = async () => ['cpu','accel','igpu','gpu'].map(deviceType => ({deviceType, description: deviceType}))
export const TranscribeModel = {
  async load(model, {device}) {
    if (model.split(',').includes(device.deviceType)) throw new Error('Device unavailable')
    return {
      supports(feature) {
        if (model === 'parakeet') return feature === 'vocabulary'
        if (model === 'cohere' || model === 'nano') return feature === 'transcript_style'
        return ['context_prompt', 'itn', 'pnc'].includes(feature)
      },
      createSession() {
        return {
          async run(pcm, options) {
            if (pcm.length === 5) return { text: JSON.stringify(options, (key, value) => key === 'signal' ? undefined : value) }
            if (pcm[0] === -1) process.exit(9)
            if (device.deviceType === 'gpu' && pcm[0] > 0) throw new Error('Out of memory')
            if (pcm.length > 96000) return { text: 'partial', truncated: true }
            if (pcm.byteOffset || (pcm.length > 32000 && pcm.length === 70400)) throw new Error('Invalid window')
            if (pcm.length > 32000) return { text: pcm[0] > 0 ? 'Meet by the library' : 'at noon.' }
            return { text: model + ' ' + device.description + ' ' + options.transcriptStyle + ' ' + pcm.length }
          },
          dispose() {},
        }
      },
      dispose() {},
    }
  }
}`

test('a GPU failure stays on CPU through an idle pause and a crashed worker restarts on GPU', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'voice-worker-'))
  const entry = join(folder, 'backend.js')
  const engine = new Engine({ entry, model: 'nano', loaded: () => {} })
  const messages: string[] = []
  const log = spyOn(console, 'error').mockImplementation(message => messages.push(String(message)))
  jest.useFakeTimers()
  try {
    await Bun.write(entry, backend)
    const clip = new Float32Array(12345).fill(0.25)
    expect(await engine.warm()).toBe('gpu')
    expect(await engine.transcribe(clip)).toBe('nano cpu clean 12345')
    jest.advanceTimersByTime(30 * 60_000)
    const final = engine.transcribe(clip)
    expect(await engine.transcribe(clip, true)).toBe('')
    expect(await final).toBe('nano cpu clean 12345')
    const long = new Float32Array(128000).fill(0.25).fill(-0.25, 48000).fill(0, 70000, 73000)
    expect(await engine.transcribe(long)).toBe('Meet by the library at noon.')
    await expect(engine.transcribe(new Float32Array([-1]))).rejects.toThrow('exit code 9')
    expect(await engine.warm()).toBe('gpu')
    expect(messages.map(message => JSON.parse(message))).toEqual(expect.arrayContaining([
      expect.objectContaining({ event: 'voice.loaded', device: 'gpu', loadMs: expect.any(Number) }),
      expect.objectContaining({ event: 'voice.worker_stderr', message: 'Out of memory' }),
      expect.objectContaining({ event: 'voice.worker_exit', code: 9 }),
    ]))
  } finally {
    jest.useRealTimers()
    log.mockRestore()
    engine.stop()
    await rm(folder, { recursive: true, force: true })
  }
})

test.each([
  ['nano', { transcriptStyle: 'clean' }],
  ['cohere', { transcriptStyle: 'clean' }],
  ['parakeet', { vocabulary: ['TaskGraph'] }],
  ['prompt-only', { prompt: 'TaskGraph', pnc: 'on', itn: 'on' }],
] as const)('worker conditions %s only with supported features', async (model, expected) => {
  const folder = await mkdtemp(join(tmpdir(), 'voice-features-'))
  const entry = join(folder, 'backend.js')
  const engine = new Engine({ entry, model, loaded() {} })
  try {
    await Bun.write(entry, backend)
    const result = await engine.transcribe(new Float32Array(5).fill(0.1), false, undefined, ['TaskGraph'])
    expect(JSON.parse(result)).toEqual({ timestamps: 'none', ...expected })
  } finally {
    engine.stop()
    await rm(folder, { recursive: true, force: true })
  }
})

test.each([['gpu', 'igpu'], ['gpu,igpu', 'accel'], ['gpu,igpu,accel', 'cpu']])('the warm worker falls back from %s to %s', async (model, expected) => {
  const folder = await mkdtemp(join(tmpdir(), 'voice-device-'))
  const entry = join(folder, 'backend.js')
  const engine = new Engine({ entry, model, loaded() {} })
  try {
    await Bun.write(entry, backend)
    expect(await engine.warm()).toBe(expected)
  } finally {
    engine.stop()
    await rm(folder, { recursive: true, force: true })
  }
})
