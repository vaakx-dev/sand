import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createLedger } from '@sand/ledger/contract'
import { migrateChats } from '../src/schema'
import { chatRemover } from '../src/remove'
import { backfill, mediaSchema, usedMedia } from '../src/media/used'

test('usedMedia retains hashes from image, document, file mediaId, and html-render mediaHashes, releasing them on delete', async () => {
  using db = new Database(':memory:')
  db.run('create table entries (id text, data text not null)')
  for (const sql of mediaSchema) db.run(sql)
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

  const kept = await usedMedia(db)(new AbortController().signal)
  const retained = () => new Set(['img-hash', 'doc-hash', 'vid-hash', 'html-vid-1', 'html-aud-2', 'not-a-real-hash'].filter(kept))
  expect(retained()).toEqual(new Set(['img-hash', 'doc-hash', 'vid-hash', 'html-vid-1', 'html-aud-2']))

  db.run("delete from entries where id = 'e2'")
  expect(retained()).toEqual(new Set(['img-hash', 'doc-hash', 'vid-hash']))
})

test('shared media follows edits and nested session deletion', async () => {
  using db = new Database(':memory:', { strict: true })
  migrateChats(createLedger(db))
  const kept = await usedMedia(db)(new AbortController().signal)
  db.exec(`insert into chats(id, created, cwd, kind, parent) values ('main', 1, '.', 'thread', null), ('child', 2, '.', 'agent', 'main');
    insert into entries(id, session, at, type, data) values
      ('a', 'main', 1, 'message', '{"content":[{"type":"image","hash":"shared"},{"type":"image","hash":"shared"}]}'),
      ('b', 'child', 2, 'html-render', '{"mediaHashes":["shared","shared",123],"nested":{"mediaHashes":["ignore"]}}');`)
  expect(kept('shared')).toBe(true)
  expect(kept('123')).toBe(false)
  expect(kept('ignore')).toBe(false)
  db.run(`update entries set data = '{"nested":[{"type":"file","mediaId":"new"}]}' where id = 'a'`)
  expect(kept('new')).toBe(true)
  expect(kept('shared')).toBe(true)
  db.run(`update entries set data = '{"type":"file","hash":"wrong"}' where id = 'b'`)
  expect(kept('shared')).toBe(false)
  expect(kept('wrong')).toBe(false)
  chatRemover(db)('main')
  expect(kept('new')).toBe(false)
})

test('a cancelled scan resumes without losing edits behind its cursor or late references', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sand-media-scan-'))
  try {
    using db = new Database(join(dir, 'index.db'))
    db.run('pragma journal_mode = wal')
    db.exec(`create table entries (id text primary key, data text not null);
      with recursive rows(i) as (values(1) union all select i+1 from rows where i<10000)
      insert into entries select i, json_object('type','document','hash','ref-' || i) from rows;`)
    for (const sql of mediaSchema) db.run(sql)
    const controller = new AbortController()
    const started = backfill(db, controller.signal)
    controller.abort()
    await started
    const indexed = db.query('select count(*) from media_refs').values()[0]![0]
    expect(indexed).toBeGreaterThan(0)
    expect(indexed).toBeLessThan(10000)
    db.run(`update entries set data = '{"mediaHashes":["edited"]}' where id = '1'`)
    db.run(`delete from entries where id = '9999'`)
    const kept = await usedMedia(db)(new AbortController().signal)
    expect(kept('ref-1')).toBe(false)
    expect(kept('edited')).toBe(true)
    expect(kept('ref-9999')).toBe(false)
    expect(kept('ref-10000')).toBe(true)
    expect(db.query('select count(*) from media_refs').values()).toEqual([[9999]])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
