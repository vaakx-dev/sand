import { Database } from 'bun:sqlite'
import { afterEach, expect, test } from 'bun:test'
import { usedMedia } from '../src/media/used'

const dbs: Database[] = []

afterEach(() => {
  for (const db of dbs.splice(0)) db.close()
})

test('usedMedia retains hashes from image, document, and file mediaId blocks', () => {
  const db = new Database(':memory:')
  dbs.push(db)
  db.run('create table entries (data text not null)')
  const insert = db.query('insert into entries (data) values (?)')
  insert.run(
    JSON.stringify({
      role: 'user',
      content: [
        { type: 'image', hash: 'img-hash', size: 10, mediaType: 'image/png' },
        { type: 'document', hash: 'doc-hash', size: 20, mediaType: 'application/pdf' },
        { type: 'file', name: 'clip.mp4', path: '/tmp/clip.mp4', size: 30, mediaType: 'video/mp4', mediaId: 'vid-hash' },
        { type: 'file', name: 'notes.bin', path: '/tmp/notes.bin', size: 5 },
      ],
    }),
  )

  expect(new Set(usedMedia(db)())).toEqual(new Set(['img-hash', 'doc-hash', 'vid-hash']))
})
