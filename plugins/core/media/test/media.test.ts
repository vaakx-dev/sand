import { createTokens } from '@sand/util/host'
import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mediaPath } from '../src/contract'
import { mediaRoute } from '../src/route'
import { createSized } from '../src/route/sized'
import { createStore } from '../src/store'

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'sand-media-'))
  dirs.push(dir)
  return dir
}

const setup = () => {
  const dir = tempDir()
  const store = createStore(join(dir, 'store'))
  const tokens = createTokens(crypto.getRandomValues(new Uint8Array(32)))
  const route = mediaRoute(store, tokens, createSized(join(dir, 'sized')))
  const urlOf = (hash: string, name: string) => `http://localhost${mediaPath}${tokens.issue(hash).token}/${name}`
  return { dir, store, route, urlOf }
}

test('putFile streams a video into the store with its sha256 hash and video extension', async () => {
  const { dir, store } = setup()
  const source = join(dir, 'clip.mp4')
  const payload = '0123456789abcdefghijklmnopqrstuvwxyz'
  await Bun.write(source, payload)

  const stored = await store.putFile(source, 'video/mp4')
  expect(stored.size).toBe(payload.length)
  expect(stored.mediaType).toBe('video/mp4')
  expect(stored.hash).toBe(new Bun.CryptoHasher('sha256').update(payload).digest('hex'))
  expect(store.path(stored).endsWith('.mp4')).toBe(true)
  expect(await Bun.file(store.path(stored)).text()).toBe(payload)

  const duplicate = await store.putFile(source, 'video/mp4')
  expect(duplicate).toEqual(stored)
})

test('mediaRoute advertises byte ranges and serves 206 slices and 416 rejections for videos', async () => {
  const { dir, store, route, urlOf } = setup()
  const source = join(dir, 'clip.mp4')
  const payload = 'abcdefghijklmnopqrstuvwxyz'
  await Bun.write(source, payload)
  const stored = await store.putFile(source, 'video/mp4')
  const url = urlOf(stored.hash, 'clip.mp4')

  const full = await route(new Request(url))
  expect(full.status).toBe(200)
  expect(full.headers.get('content-type')).toBe('video/mp4')
  expect(full.headers.get('accept-ranges')).toBe('bytes')
  expect(await full.text()).toBe(payload)

  const middle = await route(new Request(url, { headers: { range: 'bytes=5-9' } }))
  expect(middle.status).toBe(206)
  expect(middle.headers.get('content-range')).toBe('bytes 5-9/26')
  expect(middle.headers.get('accept-ranges')).toBe('bytes')
  expect(await middle.text()).toBe('fghij')

  const openEnd = await route(new Request(url, { headers: { range: 'bytes=22-' } }))
  expect(openEnd.status).toBe(206)
  expect(openEnd.headers.get('content-range')).toBe('bytes 22-25/26')
  expect(await openEnd.text()).toBe('wxyz')

  const suffix = await route(new Request(url, { headers: { range: 'bytes=-4' } }))
  expect(suffix.status).toBe(206)
  expect(suffix.headers.get('content-range')).toBe('bytes 22-25/26')
  expect(await suffix.text()).toBe('wxyz')

  const pastEnd = await route(new Request(url, { headers: { range: 'bytes=100-200' } }))
  expect(pastEnd.status).toBe(416)
  expect(pastEnd.headers.get('content-range')).toBe('bytes */26')

  const inverted = await route(new Request(url, { headers: { range: 'bytes=10-5' } }))
  expect(inverted.status).toBe(416)
  expect(inverted.headers.get('content-range')).toBe('bytes */26')
})
