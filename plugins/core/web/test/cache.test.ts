import { afterEach, expect, spyOn, test } from 'bun:test'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'
import { bundle } from '../src/bundle/build'
import { assetResponse } from '../src/page/asset'

const roots: string[] = []

const tempDir = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  roots.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const writeExtension = async (dir: string, id: string, marker: string, builtin: boolean) => {
  const entry = join(dir, 'index.ts')
  await Bun.write(entry, `export default { name: '${id}', apply() { console.log('${marker}') } }`)
  return { id, dir, entry, modules: {}, builtin }
}

const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

test('warm bundle loads from disk cache without rebuilding and serves matching eager compressed assets', async () => {
  const extDir = tempDir('sand-web-ext-')
  const cacheDir = tempDir('sand-web-cache-')
  const ext = await writeExtension(extDir, 'cached-probe', 'marker-initial', true)
  const buildSpy = spyOn(Bun, 'build')

  try {
    const cold = await bundle([ext], {}, { dir: cacheDir, build: 'source' })
    expect(buildSpy).toHaveBeenCalledTimes(1)

    const warm = await bundle([ext], {}, { dir: cacheDir, build: 'source' })
    expect(buildSpy).toHaveBeenCalledTimes(1)
    expect(warm.entry).toBe(cold.entry)
    expect(warm.preload).toEqual(cold.preload)
    expect(warm.bundled).toEqual(cold.bundled)
    expect([...warm.assets.keys()]).toEqual([...cold.assets.keys()])

    const expected = cold.assets.get(cold.entry)!.body
    const br = await assetResponse(new Request(`https://sand.localhost${warm.entry}`, { headers: { 'accept-encoding': 'br' } }), warm)
    expect(br.headers.get('content-encoding')).toBe('br')
    expect(new Uint8Array(brotliDecompressSync(await br.arrayBuffer()))).toEqual(expected)

    const gz = await assetResponse(new Request(`https://sand.localhost${warm.entry}`, { headers: { 'accept-encoding': 'gzip' } }), warm)
    expect(gz.headers.get('content-encoding')).toBe('gzip')
    expect(new Uint8Array(gunzipSync(await gz.arrayBuffer()))).toEqual(expected)
  } finally {
    buildSpy.mockRestore()
  }
})

test('Brotli upgrades leave in-flight reads intact and keep the same decoded content', async () => {
  const ext = await writeExtension(tempDir('sand-web-ext-'), 'upgrade-probe', 'upgrade-marker', true)
  const built = await bundle([ext], {})
  const { body, encoded } = built.assets.get(built.entry)!
  const first = await encoded.read('br')
  const upgrading = encoded.optimizeBrotli()
  expect(await encoded.read('br')).toBe(first)
  await upgrading
  const next = await encoded.read('br')
  expect(next.length).toBeLessThan(first.length)
  for (const bytes of [first, next]) expect(new Uint8Array(brotliDecompressSync(bytes))).toEqual(body)
})

test('cache invalidates when extension source changes in source mode or external plugin changes in packaged mode', async () => {
  const builtinRoot = tempDir('sand-web-app-')
  const builtinDir = join(builtinRoot, 'plugins', 'core')
  const userDir = tempDir('sand-web-user-')
  const cacheDir = tempDir('sand-web-cache-')
  const builtinExt = await writeExtension(builtinDir, 'core-probe', 'core-v1', true)
  const userExt = await writeExtension(userDir, 'user-probe', 'user-v1', false)

  const first = await bundle([builtinExt], {}, { dir: cacheDir, build: 'source' })
  expect(decode(first.assets.get(first.entry)!.body)).toContain('core-v1')

  await writeExtension(builtinDir, 'core-probe', 'core-v2-updated', true)
  const second = await bundle([builtinExt], {}, { dir: cacheDir, build: 'source' })
  expect(decode(second.assets.get(second.entry)!.body)).toContain('core-v2-updated')

  const packaged = await bundle([builtinExt, userExt], {}, { dir: cacheDir, build: 'build-1', appRoot: builtinRoot })
  expect(decode(packaged.assets.get(packaged.entry)!.body)).toContain('user-v1')

  await writeExtension(userDir, 'user-probe', 'user-v2-updated', false)
  const refreshed = await bundle([builtinExt, userExt], {}, { dir: cacheDir, build: 'build-1', appRoot: builtinRoot })
  expect(decode(refreshed.assets.get(refreshed.entry)!.body)).toContain('user-v2-updated')
})

test('corrupt cache entries recover by rebuilding and stale cache entries are pruned', async () => {
  const extDir = tempDir('sand-web-ext-')
  const cacheDir = tempDir('sand-web-cache-')
  const ext = await writeExtension(extDir, 'recover-probe', 'recover-marker', true)

  const initial = await bundle([ext], {}, { dir: cacheDir, build: 'b1' })
  const [cachedFile] = readdirSync(cacheDir).filter(name => name.endsWith('.bundle'))
  expect(cachedFile).toBeDefined()

  await Bun.write(join(cacheDir, cachedFile!), 'not-a-valid-bundle-cache')
  const recovered = await bundle([ext], {}, { dir: cacheDir, build: 'b1' })
  expect(recovered.entry).toBe(initial.entry)
  expect(decode(recovered.assets.get(recovered.entry)!.body)).toContain('recover-marker')

  const bytes = await Bun.file(join(cacheDir, cachedFile!)).bytes()
  bytes[bytes.byteLength - 1] = bytes[bytes.byteLength - 1]! ^ 0xff
  await Bun.write(join(cacheDir, cachedFile!), bytes)
  const afterFlip = await bundle([ext], {}, { dir: cacheDir, build: 'b1' })
  expect(afterFlip.entry).toBe(initial.entry)

  await bundle([ext], {}, { dir: cacheDir, build: 'b2' })
  await bundle([ext], {}, { dir: cacheDir, build: 'b3' })
  await bundle([ext], {}, { dir: cacheDir, build: 'b4' })
  const remaining = readdirSync(cacheDir).filter(name => name.endsWith('.bundle'))
  expect(remaining.length).toBeLessThanOrEqual(3)
})
