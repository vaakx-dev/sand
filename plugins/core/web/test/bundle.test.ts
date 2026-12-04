import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'
import { bundle } from '../src/bundle/build'
import { assetResponse } from '../src/page/asset'
import { page } from '../src/page/page'
import { manifestRoute } from '../src/pwa/manifest'
import { workerResponse } from '../src/pwa/worker'

const roots: string[] = []

afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const extension = async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sand-web-bundle-'))
  roots.push(dir)
  await Bun.write(join(dir, 'shared.ts'), `export const shared = () => 'shared-marker'`)
  await Bun.write(join(dir, 'lazy.ts'), `import { shared } from './shared'\nexport const lazy = () => 'lazy-marker' + shared()`)
  await Bun.write(
    join(dir, 'index.ts'),
    `import { shared } from './shared'\nexport default { name: 'probe', apply() { console.log(shared()); void import('./lazy').then(module => console.log(module.lazy())) } }`,
  )
  return { id: 'probe', dir, entry: join(dir, 'index.ts'), modules: {}, builtin: true }
}

const text = (body: Uint8Array) => new TextDecoder().decode(body)

test('the page loads the entry and its shared chunks up front, and code imported on demand only when asked', async () => {
  const built = await bundle([await extension()], {})
  const html = page(built, 'pc', [])
  const upFront = [built.entry, ...built.preload]
  const holding = (marker: string) => [...built.assets].filter(([, asset]) => text(asset.body).includes(marker)).map(([path]) => path)

  expect(html).toContain(`<script type="module" src="${built.entry}">`)
  expect(html).not.toContain('blocking="render"')
  for (const path of built.preload) expect(html).toContain(`<link rel="modulepreload" href="${path}">`)
  expect(holding('shared-marker').every(path => upFront.includes(path))).toBe(true)
  expect(holding('lazy-marker')).toHaveLength(1)
  expect(upFront).not.toContain(holding('lazy-marker')[0])
})

test('lazy chunks compress on demand for the requested encoding and reuse the cached result', async () => {
  const built = await bundle([await extension()], {})
  const lazyPath = [...built.assets.keys()].find(path => path !== built.entry && !built.preload.includes(path))!
  const expected = built.assets.get(lazyPath)!.body

  const brFirst = await assetResponse(new Request(`https://sand.localhost${lazyPath}`, { headers: { 'accept-encoding': 'gzip, br' } }), built)
  expect(brFirst.headers.get('content-encoding')).toBe('br')
  expect(new Uint8Array(brotliDecompressSync(await brFirst.arrayBuffer()))).toEqual(expected)

  const brSecond = await assetResponse(new Request(`https://sand.localhost${lazyPath}`, { headers: { 'accept-encoding': 'br' } }), built)
  expect(new Uint8Array(brotliDecompressSync(await brSecond.arrayBuffer()))).toEqual(expected)

  const gz = await assetResponse(new Request(`https://sand.localhost${lazyPath}`, { headers: { 'accept-encoding': 'gzip' } }), built)
  expect(gz.headers.get('content-encoding')).toBe('gzip')
  expect(new Uint8Array(gunzipSync(await gz.arrayBuffer()))).toEqual(expected)

  const plain = await assetResponse(new Request(`https://sand.localhost${lazyPath}`), built)
  expect(plain.headers.get('content-encoding')).toBeNull()
  expect(new Uint8Array(await plain.arrayBuffer())).toEqual(expected)
})

test('manifest and service worker responses compress and answer matching ETags with 304', async () => {
  const built = await bundle([await extension()], {})

  const sw = await workerResponse(built, new Request('https://sand.localhost/sw.js', { headers: { 'accept-encoding': 'br' } }))
  const swTag = sw.headers.get('etag')!
  expect(sw.status).toBe(200)
  expect(sw.headers.get('content-encoding')).toBe('br')
  expect(new TextDecoder().decode(brotliDecompressSync(await sw.arrayBuffer()))).toContain(built.entry)

  const swCached = await workerResponse(built, new Request('https://sand.localhost/sw.js', { headers: { 'if-none-match': swTag } }))
  expect(swCached.status).toBe(304)
  expect(await swCached.text()).toBe('')

  const manifest = await manifestRoute(new Request('https://sand.localhost/manifest.webmanifest', { headers: { 'accept-encoding': 'gzip' } }))
  const manifestTag = manifest.headers.get('etag')!
  expect(manifest.status).toBe(200)
  expect(manifest.headers.get('content-encoding')).toBe('gzip')
  expect(manifest.headers.get('vary')).toContain('accept-encoding')
  expect(JSON.parse(new TextDecoder().decode(gunzipSync(await manifest.arrayBuffer()))).name).toBe('sand')

  const manifestCached = await manifestRoute(
    new Request('https://sand.localhost/manifest.webmanifest', { headers: { 'if-none-match': manifestTag } }),
  )
  expect(manifestCached.status).toBe(304)
})
