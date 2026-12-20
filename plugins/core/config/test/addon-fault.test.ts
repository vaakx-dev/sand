import { addonFault } from '@sand/util/release'
import { afterEach, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { type Context, createApp, scopeStatus } from 'drydock'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { cli, coreProblems } from '../src/contract'

const homes: string[] = []

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true })
})

const writePlugin = async (dir: string, name: string, body: string, needs?: string) => {
  await Bun.write(join(dir, 'package.json'), JSON.stringify({ name, type: 'module', sand: { runtime: './index.ts' } }))
  const inject = needs ? `inject: { dependency: { kind: 'service', id: '${needs}' } },` : ''
  await Bun.write(join(dir, 'index.ts'), `export default { name: '${name}', ${inject} apply(ctx) { ${body} } }\n`)
}

function disposed(app: Context, name: string) {
  return new Promise<void>(resolve => {
    app.on(scopeStatus, scope => {
      if (scope.name === name && scope.status === 'disposed') resolve()
    })
  })
}

test('an add-on that fails to load is turned off and recorded, and is no core problem', async () => {
  const home = mkdtempSync(join(tmpdir(), 'sand-fault-'))
  homes.push(home)
  const builtins = join(home, 'core', 'plugins')
  const addon = join(home, 'plugins', 'coding')
  await Bun.write(join(addon, 'sand-addon.json'), JSON.stringify({ id: 'coding', source: 'test', version: '1', hash: 'a', sha256: 'b' }))
  await writePlugin(join(addon, 'broken'), 'broken', "throw new Error('sessionSettle is not exported')")
  await writePlugin(join(addon, 'fine'), 'fine', '')

  const app = createApp()
  app.provide(cli, { place: 'runtime', home, cwd: home, builtins, safe: false, sandbox: false, args: [], exit() {} })
  const disabled = disposed(app, 'broken')
  app.load(resolve(import.meta.dir, '..', 'src', 'index.ts'))
  await disabled
  await app.settled()

  const fault = await addonFault(addon)
  expect(fault).toMatchObject({ build: 'source' })
  expect(fault?.error).toContain('sessionSettle is not exported')
  expect(coreProblems(app)).toEqual([])
  expect(app.scopes().filter(scope => scope.name === 'fine' && scope.status === 'active')).toEqual([])
  await app.dispose()
})

test('a busy plugin keeps its dependents pending until it recovers, then only missing dependencies fault', async () => {
  const home = mkdtempSync(join(tmpdir(), 'sand-fault-'))
  homes.push(home)
  const builtins = join(home, 'core', 'plugins')
  const addon = join(home, 'plugins', 'search')
  const dependent = join(home, 'plugins', 'catalog')
  const missing = join(home, 'plugins', 'preview')
  for (const [id, needs] of [['catalog', 'llm'], ['preview', 'absent']] as const) {
    const folder = join(home, 'plugins', id)
    await Bun.write(join(folder, 'sand-addon.json'), JSON.stringify({ id, source: 'test', version: '1', hash: 'a', sha256: 'b' }))
    await writePlugin(join(folder, id), id, '', needs)
  }
  const path = join(home, 'sand.db')
  using db = new Database(path)
  db.run('BEGIN EXCLUSIVE')
  await Bun.write(join(addon, 'sand-addon.json'), JSON.stringify({ id: 'search', source: 'test', version: '1', hash: 'a', sha256: 'b' }))
  await writePlugin(
    join(addon, 'index'),
    'index',
    `using db = new (require('bun:sqlite').Database)(${JSON.stringify(path)})
     db.run('CREATE TABLE entries (id INTEGER)')
     ctx.provide({ kind: 'service', id: 'llm' }, {})`,
  )

  const app = createApp()
  app.provide(cli, { place: 'runtime', home, cwd: home, builtins, safe: false, sandbox: false, args: [], exit() {} })
  const disabled = disposed(app, 'preview')
  app.load(resolve(import.meta.dir, '..', 'src', 'index.ts'))
  await app.settled()

  const scope = (name: string) => app.scopes().find(scope => scope.name === name)
  const original = scope('index')?.plugin
  expect(scope('index')?.error).toMatchObject({ code: 'SQLITE_BUSY' })
  expect(scope('catalog')?.status).toBe('pending')
  db.run('COMMIT')
  await disabled
  await app.settled()
  expect(scope('catalog')?.status).toBe('active')
  expect(scope('index')?.plugin).toBe(original)
  expect(await addonFault(addon)).toBeUndefined()
  expect(await addonFault(dependent)).toBeUndefined()
  expect((await addonFault(missing))?.error).toContain('waiting for: absent')
  await app.dispose()
}, 20_000)
