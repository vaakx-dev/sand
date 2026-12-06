import { expect, test } from 'bun:test'
import { EdgeCache } from '../src/cache'

const assetUrl = new URL('http://127.0.0.1:4317/assets/app-abc123.js')

const immutableHeaders = (extra: Record<string, string> = {}) =>
  new Headers({
    'content-type': 'application/javascript',
    'cache-control': 'public, max-age=31536000, immutable',
    etag: '"abc123"',
    ...extra,
  })

test('EdgeCache caches immutable assets per encoding and answers HEAD and 304 without upstream', async () => {
  const cache = new EdgeCache()
  const reqBr = new Request(assetUrl, { headers: { 'accept-encoding': 'gzip, br' } })
  const reqGzip = new Request(assetUrl, { headers: { 'accept-encoding': 'gzip' } })

  expect(cache.match(assetUrl, reqBr)).toBeUndefined()

  const stored = await cache.store(assetUrl, reqBr, new Response('br-bytes'), immutableHeaders({ 'content-encoding': 'br' }))
  expect(stored?.status).toBe(200)
  expect(await stored?.text()).toBe('br-bytes')

  const hit = cache.match(assetUrl, new Request(assetUrl, { headers: { 'accept-encoding': 'br, deflate' } }))
  expect(hit?.status).toBe(200)
  expect(hit?.headers.get('content-encoding')).toBe('br')
  expect(await hit?.text()).toBe('br-bytes')

  expect(cache.match(assetUrl, reqGzip)).toBeUndefined()

  const notModified = cache.match(assetUrl, new Request(assetUrl, { headers: { 'accept-encoding': 'br', 'if-none-match': '"abc123"' } }))
  expect(notModified?.status).toBe(304)

  const head = cache.match(assetUrl, new Request(assetUrl, { method: 'HEAD', headers: { 'accept-encoding': 'br' } }))
  expect(head?.status).toBe(200)
  expect(await head?.text()).toBe('')
})

test('EdgeCache skips non-immutable responses and range requests', async () => {
  const cache = new EdgeCache()
  const req = new Request(assetUrl, { headers: { 'accept-encoding': 'br' } })

  const skipped = await cache.store(assetUrl, req, new Response('dynamic'), new Headers({ 'cache-control': 'no-cache' }))
  expect(skipped).toBeUndefined()
  expect(cache.match(assetUrl, req)).toBeUndefined()

  await cache.store(assetUrl, req, new Response('immutable-body'), immutableHeaders())
  const rangeReq = new Request(assetUrl, { headers: { 'accept-encoding': 'br', range: 'bytes=0-4' } })
  expect(cache.match(assetUrl, rangeReq)).toBeUndefined()
})
