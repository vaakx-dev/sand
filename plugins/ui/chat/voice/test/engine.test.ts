import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Engine } from '../src/runtime/local/engine'
import { previewOf } from '../src/web/segments'

const backend = `
export const getAvailableBackendsAsync = async () => ['cpu','gpu'].map(deviceType => ({deviceType, description: deviceType}))
export const TranscribeModel = {
  async load(model, {device}) {
    return {
      createSession() {
        return {
          async run(pcm, options) {
            if (device.deviceType === 'gpu' && pcm[0] > 0) throw new Error('Out of memory')
            if (pcm.length > 96000) return { text: 'partial', truncated: true }
            if (pcm.byteOffset || (pcm.length > 32000 && pcm.length === 70400)) throw new Error('Invalid window')
            if (pcm.length > 32000) return { text: pcm[0] > 0 ? 'Meet by the library' : 'The library at noon.' }
            return { text: model + ' ' + device.description + ' ' + options.transcriptStyle + ' ' + pcm.length }
          },
          dispose() {},
        }
      },
      dispose() {},
    }
  }
}`

test('the worker retries failed GPU inference on CPU, stays there, then releases the device on stop', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'voice-worker-'))
  const entry = join(folder, 'backend.js')
  const file = join(folder, 'clip.wav')
  const engine = new Engine({ entry, model: 'nano', loaded: () => {} })
  try {
    await Bun.write(entry, backend)
    const clip = previewOf(new Float32Array(12345).fill(0.25), 0)
    if (!clip) throw new Error('Missing speech')
    await Bun.write(file, clip.audio)
    expect(await engine.warm()).toBe('gpu')
    expect(await engine.transcribe(file)).toBe('nano cpu verbatim 12345')
    const final = engine.transcribe(file)
    expect(await engine.transcribe(file, true)).toBe('')
    expect(await final).toBe('nano cpu verbatim 12345')
    const long = new Float32Array(128000).fill(0.25).fill(-0.25, 48000).fill(0, 70000, 73000)
    await Bun.write(file, previewOf(long, 0)!.audio)
    expect(await engine.transcribe(file)).toBe('Meet by the library at noon.')
    engine.stop()
    expect(await engine.warm()).toBe('gpu')
  } finally {
    engine.stop()
    await rm(folder, { recursive: true, force: true })
  }
})
