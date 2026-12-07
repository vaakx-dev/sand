import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { builtinPlugins, userPlugins } from '../src/find'

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempDir(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

test('single-pass discovery reads id, sand metadata and contract path, and stops at each plugin root', async () => {
  const root = tempDir('sand-find-')
  const alpha = join(root, 'group', 'alpha')
  await Bun.write(
    join(alpha, 'package.json'),
    JSON.stringify({
      name: '@sand/alpha',
      exports: { './contract': './src/contract.ts' },
      sand: { runtime: './src/index.ts', feature: 'alpha' },
    }),
  )
  await Bun.write(join(alpha, 'nested', 'package.json'), JSON.stringify({ name: '@sand/ignored-nested' }))
  await Bun.write(join(root, '.hidden', 'package.json'), JSON.stringify({ name: '@sand/hidden' }))
  await Bun.write(join(root, 'node_modules', 'dep', 'package.json'), JSON.stringify({ name: '@sand/dep' }))
  const broken = join(root, 'broken')
  await Bun.write(join(broken, 'package.json'), '{not json')

  const found = (await builtinPlugins(root)).sort((a, b) => a.id.localeCompare(b.id))
  expect(found).toEqual([
    {
      id: 'alpha',
      dir: alpha,
      sand: { runtime: './src/index.ts', feature: 'alpha' },
      contract: resolve(alpha, './src/contract.ts'),
    },
    {
      id: 'broken',
      dir: broken,
      sand: {},
    },
  ])
})

test('temp plugin roots are never stale-cached, and userPlugins includes own plugins and explicit paths', async () => {
  const root = tempDir('sand-find-temp-')
  const first = join(root, 'one')
  await Bun.write(join(first, 'package.json'), JSON.stringify({ name: '@sand/one', sand: { runtime: './index.ts' } }))
  expect((await builtinPlugins(root)).map(plugin => plugin.id)).toEqual(['one'])

  const second = join(root, 'two')
  await Bun.write(join(second, 'package.json'), JSON.stringify({ name: '@sand/two', sand: { host: './host.ts' } }))
  expect((await builtinPlugins(root)).map(plugin => plugin.id).sort()).toEqual(['one', 'two'])

  const explicit = tempDir('sand-find-explicit-')
  await Bun.write(
    join(explicit, 'package.json'),
    JSON.stringify({ exports: { './contract': './contract.ts' }, sand: { runtime: './main.ts' } }),
  )
  const user = await userPlugins(root, { [explicit]: { enabled: true } }, 'source')
  expect(user.find(plugin => plugin.id === 'one')?.sand).toEqual({ runtime: './index.ts' })
  expect(user.find(plugin => plugin.id === explicit)).toEqual({
    id: explicit,
    dir: explicit,
    sand: { runtime: './main.ts' },
    contract: resolve(explicit, './contract.ts'),
  })
})

test('builtinPlugins caches immutable built-in roots across repeated calls', async () => {
  const builtins = resolve(import.meta.dir, '..', '..', '..')
  const first = await builtinPlugins(builtins)
  const second = await builtinPlugins(builtins)
  expect(second).toBe(first)
  expect(first.some(plugin => plugin.id === 'config' && plugin.contract?.endsWith('contract.ts'))).toBe(true)
})
