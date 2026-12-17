import { expect, test } from 'bun:test'
import { afterOverlap } from '../src/boundary'
import { Transcript } from '../src/web/transcript'

test('forced boundaries tolerate clipped edges without stripping repeated words or splitting contractions', () => {
  expect(afterOverlap('Go to the sto', 'to the store now')).toBe('Go to the store now')
  expect(afterOverlap('Arrive at the library', 'rive at the library tomorrow')).toBe('Arrive at the library tomorrow')
  expect(afterOverlap("I can't", 't-shirt sizes')).toBe("I can't t-shirt sizes")
  expect(afterOverlap('very', 'very fast')).toBe('very very fast')
  expect(afterOverlap('we can’t go', "can't go now")).toBe('we can’t go now')
})

test('cloud prompts and stitching keep the rolling tail through a one-word segment', async () => {
  const prompts: (string | undefined)[] = []
  const committed: string[] = []
  const transcript = new Transcript({
    destination: 'cloud', signal: new AbortController().signal, warn() {}, interrupt() {},
    target: { update: () => true, commit: text => { committed.push(text); return true }, release() {}, cancel() {} },
    model: { async transcribe(audio, _destination, _preview, _signal, prompt) {
      prompts.push(prompt)
      return audio.text()
    } },
  })
  transcript.roll(new Blob(['Meet me at']), false)
  transcript.roll(new Blob(['noon']), true)
  await transcript.finish(new Blob(['at noon tomorrow']))
  expect(committed).toEqual(['Meet me at', 'noon', 'tomorrow'])
  expect(prompts).toEqual(['', 'Meet me at', 'Meet me at noon'])
})
