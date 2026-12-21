import { fileHash, removeFolder } from '@sand/util/fs'
import { storedZip } from '@sand/zip'
import { expect, test } from 'bun:test'
import { mkdtemp, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assetFor, install } from '../src/browser/install'

test('selects the full stealth distribution only on published targets', () => {
  for (const [platform, name] of [['darwin', 'macos'], ['linux', 'linux']] as const) {
    expect(assetFor(platform, 'arm64')?.url).toEndWith(`obscura-aarch64-${name}-stealth.tar.gz`)
    expect(assetFor(platform, 'x64')?.url).toEndWith(`obscura-x86_64-${name}-stealth.tar.gz`)
  }
  expect(assetFor('win32', 'x64')?.url).toEndWith('obscura-x86_64-windows-stealth.zip')
  expect(assetFor('win32', 'arm64')).toBeUndefined()
  expect(assetFor('linux', 'ia32')).toBeUndefined()
})

test.each(['zip', 'tar.gz'])('publishes the verified %s distribution once, never a partial executable', async suffix => {
  const root = await mkdtemp(join(tmpdir(), 'web-install-'))
  const folder = join(root, 'release')
  const files = suffix === 'zip' ? ['obscura.exe', 'obscura-worker.exe', 'msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll'] : ['obscura', 'obscura-worker']
  const payload = suffix === 'zip'
    ? storedZip(files.map(name => [name, new TextEncoder().encode(name)]))
    : await new Bun.Archive(Object.fromEntries(files.map(name => [name, name])), { compress: 'gzip' }).bytes()
  const release = Promise.withResolvers<void>()
  const requested = Promise.withResolvers<void>()
  let requests = 0
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch() {
    requests++
    requested.resolve()
    await release.promise
    return new Response(payload)
  } })
  const signal = new AbortController().signal
  const asset = { url: `${server.url}archive.${suffix}`, binary: files[0]!, hash: fileHash(payload) }
  try {
    const first = install(folder, asset, signal)
    await requested.promise
    await install(folder, asset, signal)
    expect(await Bun.file(join(folder, asset.binary)).exists()).toBeFalse()
    release.resolve()
    await first
    expect(requests).toBe(1)
    expect((await readdir(folder)).sort()).toEqual(files.sort())
    for (const name of files) expect(await Bun.file(join(folder, name)).text()).toBe(name)
    await expect(install(join(root, 'bad'), { ...asset, hash: 'wrong' }, signal)).rejects.toThrow('checksum')
    expect(await readdir(root)).toEqual(['release'])
  } finally {
    release.resolve()
    await server.stop(true)
    await removeFolder(root)
  }
})
