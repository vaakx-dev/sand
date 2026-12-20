import { expect, test } from 'bun:test'
import { IDBFactory } from 'fake-indexeddb'
import { clips, type Clip } from '../src/web/clips'

function recording(at: number, size = 4): Clip {
  return { id: String(at), at, thread: 'draft', destination: 'local', samples: new Float32Array(size).fill(0.25) }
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
  const newest = recording(13, 35)
  expect(await again.scan(newest)).toEqual([{ id: '13', thread: 'draft' }, { id: '12', thread: 'draft' }])
  expect((await again.load('13'))?.samples).toEqual(newest.samples)
  await again.remove('13')
  again.close()
  const final = clips(db, 160)
  expect(await final.scan()).toEqual([{ id: '12', thread: 'draft' }])
  final.close()
})
