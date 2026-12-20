import { expect, test } from 'bun:test'
import { chunkSamples, sampleRate } from '../src/audio'
import { Segments } from '../src/runtime/segments'
import { Stream } from '../src/runtime/stream'

test('continuous speech uses a quiet point without replaying or dropping samples', () => {
  const segments = new Segments()
  const samples = Int16Array.from({ length: 36 * sampleRate }, (_, i) => 4000 + i % 15000)
  samples.fill(250, 12 * sampleRate, 12 * sampleRate + 1600)
  const clips: Float32Array[] = []
  for (let i = 0; i < samples.length; i += chunkSamples) segments.append(samples.subarray(i, i + chunkSamples), clip => clips.push(clip))
  segments.finish(clip => clips.push(clip))
  expect(clips[0]!.length).toBeGreaterThan(12 * sampleRate)
  expect(clips[0]!.length).toBeLessThan(12 * sampleRate + 1600)
  let index = 0
  for (const clip of clips) expect(clip.every(sample => sample * 32768 === samples[index++])).toBe(true)
  expect(index).toBe(samples.length)
})

test('a noisy pause seals a phrase once, even with a late preview and a failed final pass', async () => {
  const partials: string[] = []
  const delayed = Promise.withResolvers<string>()
  let attempts = 0
  const stream = new Stream({
    id: 'test', model: 'test', partial: ({ text }) => partials.push(text),
    preview: () => delayed.promise,
    async recognize(clip, _, prompt) {
      if (clip.includes(0.25)) return 'Meet at the library.'
      expect(prompt).toBe('Meet at the library.')
      if (!attempts++) throw new Error('Offline')
      return 'Bring the notebook.'
    },
  })
  let index = 0
  function send(value: number, count: number) {
    const bytes = new Uint8Array(new Int16Array(1600).fill(value).buffer).toBase64()
    for (let i = 0; i < count; i++) stream.chunk(index++, bytes)
  }
  send(8192, 25)
  send(500, 4)
  await Promise.resolve()
  expect(partials).toEqual(['Meet at the library.'])
  delayed.resolve('Late preview')
  send(-8192, 10)
  await expect(stream.finish(index)).rejects.toThrow('Offline')
  expect(await stream.finish(index)).toEqual(['Meet at the library.', 'Bring the notebook.'])
  expect(partials).toEqual(['Meet at the library.', 'Bring the notebook.'])
})
