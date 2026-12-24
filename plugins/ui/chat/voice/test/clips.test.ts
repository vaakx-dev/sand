import { expect, test } from 'bun:test'
import { IDBFactory } from 'fake-indexeddb'
import { maxChunkSamples } from '../src/audio'
import { CaptureBuffer, clipParts, clips, type Clip } from '../src/web/clips'

function recording(at: number, size = 8): Clip {
  return { id: String(at), at, thread: 'draft', destination: 'local', parts: [new Int16Array(size).fill(8192)] }
}

test('reopening the ring restores uncommitted speech and prunes oldest by both count and bytes', async () => {
  const db = new IDBFactory()
  const first = clips(db, 160)
  for (let at = 1; at <= 12; at++) await first.scan(recording(at))
  first.close()
  const again = clips(db, 160)
  expect(await again.scan()).toHaveLength(10)
  expect(await again.load('2')).toBeUndefined()
  expect(await again.load('3')).toMatchObject(recording(3))
  const newest = recording(13, 70)
  expect(await again.scan(newest)).toEqual([{ id: '13', thread: 'draft' }, { id: '12', thread: 'draft' }])
  expect((await again.load('13'))?.parts).toEqual(newest.parts)
  await again.remove('13')
  again.close()
  const final = clips(db, 160)
  expect(await final.scan()).toEqual([{ id: '12', thread: 'draft' }])
  final.close()
})

test('capture buffer stores compact int16 chunks and reads legacy float32 clips cleanly', () => {
  const buffer = new CaptureBuffer()
  expect(buffer.hasAudio()).toBe(false)
  const block = new Float32Array(maxChunkSamples + 100).fill(0.5)
  buffer.append(block)
  expect(buffer.hasAudio()).toBe(true)
  const parts = buffer.take()
  expect(parts).toHaveLength(2)
  expect(parts![0]!.length).toBe(maxChunkSamples)
  expect(parts![1]!.length).toBe(100)
  expect(parts![0]![0]).toBe(16384)
  expect(buffer.take()).toBeUndefined()

  const legacy: Clip = { id: 'old', at: 1, thread: 'draft', destination: 'local', samples: new Float32Array([0.5, -0.5, 1]) }
  expect(clipParts(legacy)).toEqual([Int16Array.of(16384, -16384, 32767)])
})
