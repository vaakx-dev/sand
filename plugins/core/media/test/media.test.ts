import { createTokens } from '@sand/util/host'
import { afterEach, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { collect } from '../src/gc'
import { mediaPath } from '../src/contract'
import { mediaRoute, serveStored } from '../src/route'
import { createSized } from '../src/route/sized'
import { signedLink, verifySignedPath } from '../src/sign'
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

test('audio files store with audio extensions, serve HEAD and 206 ranges, and escape special chars in signed links', async () => {
  const { dir, store, route } = setup()
  const source = join(dir, "demo (1)'s.mp3")
  const payload = 'ID3audio-payload-bytes-0123456789'
  await Bun.write(source, payload)
  const stored = await store.putFile(source, 'audio/mpeg')

  expect(store.path(stored).endsWith('.mp3')).toBe(true)

  const tokens = createTokens(crypto.getRandomValues(new Uint8Array(32)))
  const link = signedLink(tokens, stored.hash, "demo (1)'s.mp3")
  expect(link.url).not.toMatch(/[()' ]/)

  const directRoute = mediaRoute(store, tokens, createSized(join(dir, 'sized2')))
  const fullUrl = `http://localhost${link.url}`

  const head = await directRoute(new Request(fullUrl, { method: 'HEAD' }))
  expect(head.status).toBe(200)
  expect(head.headers.get('content-type')).toBe('audio/mpeg')
  expect(head.headers.get('content-length')).toBe(String(payload.length))
  expect(await head.text()).toBe('')

  const slice = serveStored(store, stored.hash, new Request(fullUrl, { headers: { range: 'bytes=3-7' } }))
  expect(slice?.status).toBe(206)
  expect(slice?.headers.get('content-type')).toBe('audio/mpeg')
  expect(slice?.headers.get('content-range')).toBe(`bytes 3-7/${payload.length}`)
  expect(slice?.headers.get('content-length')).toBe('5')
  expect(await slice?.text()).toBe('audio')

  expect(serveStored(store, '0'.repeat(64), new Request(fullUrl))).toBeUndefined()
  expect((await route(new Request('http://localhost/media/invalid/a.mp3'))).status).toBe(403)

  const outOfRange = serveStored(store, stored.hash, new Request(fullUrl, { headers: { range: 'bytes=999-1000' } }), {
    'access-control-allow-origin': '*',
  })
  expect(outOfRange?.status).toBe(416)
  expect(outOfRange?.headers.get('access-control-allow-origin')).toBe('*')
  expect(outOfRange?.headers.get('x-content-type-options')).toBe('nosniff')
  expect(outOfRange?.headers.get('content-range')).toBe(`bytes */${payload.length}`)
})

test('verifySignedPath accepts authentic tokens (including expired) and rejects forged signatures', () => {
  const key = crypto.getRandomValues(new Uint8Array(32))
  const tokens = createTokens(key)
  const hash = 'a'.repeat(64)
  const valid = signedLink(tokens, hash, 'clip (1).mp4')

  expect(verifySignedPath(tokens, valid.url)).toEqual({ hash, name: 'clip (1).mp4' })

  const expiredStamp = 1_000
  const expiredMac = new Bun.CryptoHasher('sha256', key).update(`${hash}.${expiredStamp}`).digest('base64url')
  const expiredUrl = `${mediaPath}${hash}.${expiredStamp}.${expiredMac}/old.mp4`
  expect(tokens.check(`${hash}.${expiredStamp}.${expiredMac}`)).toBeUndefined()
  expect(verifySignedPath(tokens, expiredUrl)).toEqual({ hash, name: 'old.mp4' })

  const forgedUrl = `${mediaPath}${hash}.${Date.now() + 60_000}.forged_signature/clip.mp4`
  expect(verifySignedPath(tokens, forgedUrl)).toBeUndefined()
  expect(verifySignedPath(tokens, `${mediaPath}${hash}.${expiredStamp}.${expiredMac}/extra/clip.mp4`)).toBeUndefined()
  expect(verifySignedPath(tokens, `http://[::1]${valid.url}`)).toBeUndefined()
})

test('collection waits for all reference indexes and yields while sweeping old files', async () => {
  const { store } = setup()
  const folder = store.folder
  const old = new Date(Date.now() - 2 * 86_400_000)
  const paths: string[] = []
  for (let i = 0; i < 300; i++) {
    const path = join(folder, `${i.toString(16).padStart(64, '0')}.jpg`)
    writeFileSync(path, 'image')
    utimesSync(path, old, old)
    paths.push(path)
  }
  const marker = join(folder, '.collected')
  const ready = Promise.withResolvers<(hash: string) => boolean>()
  const entered = Promise.withResolvers<void>()
  const pending = collect(folder, new Set([() => {
    entered.resolve()
    return ready.promise
  }]), new AbortController().signal)
  await entered.promise
  expect(existsSync(marker)).toBe(false)
  expect(await Bun.file(paths[0]!).exists()).toBe(true)
  let ticks = 0
  const timer = setInterval(() => ticks++, 1)
  try {
    ready.resolve(hash => hash === '0'.repeat(64))
    await pending
  } finally {
    clearInterval(timer)
  }
  expect(ticks).toBeGreaterThan(0)
  expect(existsSync(marker)).toBe(true)
  expect(await Bun.file(paths[0]!).exists()).toBe(true)
  expect(await Bun.file(paths[1]!).exists()).toBe(false)
  const unused = new Set([async () => () => false])
  await collect(folder, unused, new AbortController().signal)
  expect(await Bun.file(paths[0]!).exists()).toBe(true)
  utimesSync(marker, old, old)
  await collect(folder, unused, new AbortController().signal)
  expect(await Bun.file(paths[0]!).exists()).toBe(false)
})
