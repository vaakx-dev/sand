import { Database } from 'bun:sqlite'
import { afterEach, expect, test } from 'bun:test'
import { usedMedia } from '../src/media/used'

const dbs: Database[] = []

afterEach(() => {
  for (const db of dbs.splice(0)) db.close()
})

test('usedMedia retains hashes from image, document, file mediaId, and html-render mediaHashes, releasing them on delete', () => {
  const db = new Database(':memory:')
  dbs.push(db)
  db.run('create table entries (id text, data text not null)')
  const insert = db.query('insert into entries (id, data) values (?, ?)')
  insert.run(
    'e1',
    JSON.stringify({
      role: 'user',
      content: [
        { type: 'image', hash: 'img-hash', size: 10, mediaType: 'image/png' },
        { type: 'document', hash: 'doc-hash', size: 20, mediaType: 'application/pdf' },
        { type: 'file', name: 'clip.mp4', path: '/tmp/clip.mp4', size: 30, mediaType: 'video/mp4', mediaId: 'vid-hash' },
        { type: 'file', name: 'notes.bin', path: '/tmp/notes.bin', size: 5 },
        { type: 'text', text: '{"mediaHashes":["not-a-real-hash"]}' },
      ],
    }),
  )
  insert.run('e2', JSON.stringify({ id: 'render-1', title: 'Clip', mediaHashes: ['html-vid-1', 'html-aud-2'] }))

  expect(new Set(usedMedia(db)())).toEqual(new Set(['img-hash', 'doc-hash', 'vid-hash', 'html-vid-1', 'html-aud-2']))

  db.run("delete from entries where id = 'e2'")
  expect(new Set(usedMedia(db)())).toEqual(new Set(['img-hash', 'doc-hash', 'vid-hash']))
})
