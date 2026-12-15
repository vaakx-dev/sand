import { afterAll, expect, test } from 'bun:test'
import { moduleFiles } from '@sand/util/release'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { runtimeDeps } from '../src/build'

const temp = await mkdtemp(join(tmpdir(), 'sand-deps-'))

afterAll(() => rm(temp, { recursive: true, force: true }))

const writePackage = async (dir: string, manifest: Record<string, unknown>) => {
  await Bun.write(join(dir, 'package.json'), JSON.stringify({ main: 'index.js', ...manifest }))
  await Bun.write(join(dir, 'index.js'), `module.exports = ${JSON.stringify(manifest.version)}\n`)
}

const versionSeenFrom = async (from: string, name: string) => {
  const entry = Bun.resolveSync(name, from)
  const manifest: { version: string } = await Bun.file(join(dirname(entry), 'package.json')).json()
  return manifest.version
}

test('each package keeps the version it depends on when two versions of a library are needed', async () => {
  const source = join(temp, 'source')
  await Bun.write(join(source, 'package.json'), JSON.stringify({ name: 'root', workspaces: ['app'] }))
  await writePackage(join(source, 'app'), { name: 'app', version: '0.0.0', dependencies: { x: '^1', y: '^1', z: '^1' } })
  await writePackage(join(source, 'node_modules', 'x'), { name: 'x', version: '1.0.0' })
  await writePackage(join(source, 'node_modules', 'z'), { name: 'z', version: '1.0.0' })
  await writePackage(join(source, 'node_modules', 'y'), { name: 'y', version: '1.0.0', dependencies: { x: '^2' } })
  await writePackage(join(source, 'node_modules', 'y', 'node_modules', 'x'), { name: 'x', version: '2.0.0', dependencies: { z: '^2' } })
  await writePackage(join(source, 'node_modules', 'y', 'node_modules', 'x', 'node_modules', 'z'), { name: 'z', version: '2.0.0' })

  const deps = await runtimeDeps(source, { packages: [{ name: 'app', dir: join(source, 'app'), dependencies: ['x', 'y', 'z'] }] })
  const release = join(temp, 'release')
  for (const file of await moduleFiles(deps)) await Bun.write(join(release, ...file.path.split('/')), file.bytes)

  const nestedX = join(release, 'node_modules', 'y', 'node_modules', 'x')
  expect(await versionSeenFrom(release, 'x')).toBe('1.0.0')
  expect(await versionSeenFrom(release, 'z')).toBe('1.0.0')
  expect(await versionSeenFrom(join(release, 'node_modules', 'y'), 'x')).toBe('2.0.0')
  expect(await versionSeenFrom(nestedX, 'z')).toBe('2.0.0')
})

test('an asset policy keeps entry points and licenses, fails on stale globs and only drops optional edges', async () => {
  const root = join(temp, 'assets')
  const library = join(root, 'node_modules', 'library')
  await writePackage(root, { name: 'root' })
  await writePackage(library, { name: 'library', optionalDependencies: { native: '*' } })
  await writePackage(join(root, 'node_modules', 'native'), { name: 'native' })
  await Bun.write(join(library, 'dist', 'LICENSE_worker'), 'license')
  await Bun.write(join(library, 'dist', 'worker.js'), 'worker')
  await Bun.write(join(library, 'dist', 'demo.js'), 'demo')
  const assets = { library: { served: ['dist/worker.js'], files: [], omitOptional: ['native'] } }
  const deps = (dependencies: string[]) => runtimeDeps(root, { packages: [{ name: 'app', dir: root, dependencies }], assets })
  const files = await moduleFiles(await deps(['library']))
  expect(files.map(file => file.path)).toEqual([
    'node_modules/library/dist/LICENSE_worker',
    'node_modules/library/dist/worker.js',
    'node_modules/library/index.js',
    'node_modules/library/package.json',
  ])
  expect((await deps(['library', 'native'])).map(dep => dep.name)).toEqual(['library', 'native'])
  assets.library.served = ['dist/*.wasm']
  await expect(moduleFiles(await deps(['library']))).rejects.toThrow('node_modules/library/dist/*.wasm')
})

test('two workspace packages that need different versions of one library stop the build', async () => {
  const source = join(temp, 'direct')
  await Bun.write(join(source, 'package.json'), JSON.stringify({ name: 'root', workspaces: ['a', 'b'] }))
  await writePackage(join(source, 'a'), { name: 'a', version: '0.0.0', dependencies: { x: '^1' } })
  await writePackage(join(source, 'b'), { name: 'b', version: '0.0.0', dependencies: { x: '^2' } })
  await writePackage(join(source, 'node_modules', 'x'), { name: 'x', version: '1.0.0' })
  await writePackage(join(source, 'b', 'node_modules', 'x'), { name: 'x', version: '2.0.0' })

  const packages = [
    { name: 'a', dir: join(source, 'a'), dependencies: ['x'] },
    { name: 'b', dir: join(source, 'b'), dependencies: ['x'] },
  ]
  await expect(runtimeDeps(source, { packages })).rejects.toThrow('sand needs one version of x, found 1.0.0 and 2.0.0')
})
