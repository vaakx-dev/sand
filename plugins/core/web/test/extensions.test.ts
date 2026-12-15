import { createApp, definePlugin } from 'drydock'
import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mountExtensions } from '../src/boot/extensions'
import { deferredExtensions } from '../src/contract'
import { discover } from '../src/extensions/discover'

const roots: string[] = []

const root = () => {
  const dir = mkdtempSync(join(tmpdir(), 'sand-web-'))
  roots.push(dir)
  return dir
}

const plugin = (dir: string, name: string) => Bun.write(join(dir, 'package.json'), JSON.stringify({ name, sand: { web: './src/index.ts' } }))

afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true })
})

test('built-in extensions are known by web id or package name, and a user plugin named the same replaces one', async () => {
  const builtins = root()
  const user = root()
  await plugin(join(builtins, 'bots', 'ui'), '@sand/bot-views')
  await Bun.write(join(builtins, 'devices', 'phone', 'package.json'), JSON.stringify({ name: '@sand/phone', sand: { web: './src/web/index.ts', ids: { web: 'devices-ui' } } }))
  await plugin(join(user, 'devices-ui'), 'my-devices')

  const found = await discover(
    [
      { dir: builtins, builtin: true },
      { dir: user, builtin: false },
    ],
    [],
    'test',
  )

  expect(found.map(({ id, dir }) => [id, dir]).sort()).toEqual([
    ['bot-views', join(builtins, 'bots', 'ui')],
    ['devices-ui', join(user, 'devices-ui')],
  ])
})

test("an installed add-on's extensions are known by package name, so they replace the built-in ones", async () => {
  const builtins = root()
  const user = root()
  await plugin(join(builtins, 'git', 'git'), '@sand/git')
  await Bun.write(join(user, 'git', 'sand-addon.json'), '{}')
  await plugin(join(user, 'git', 'git', 'git'), '@sand/git')
  await plugin(join(user, 'git', 'ui', 'branch'), '@sand/branch')

  const found = await discover(
    [
      { dir: builtins, builtin: true },
      { dir: user, builtin: false },
    ],
    [],
    'test',
  )

  expect(found.map(({ id, dir }) => [id, dir]).sort()).toEqual([
    ['branch', join(user, 'git', 'ui', 'branch')],
    ['git', join(user, 'git', 'git', 'git')],
  ])
})

test('an add-on that did not load with this build is left out, and tried again with another build', async () => {
  const user = root()
  await Bun.write(join(user, 'git', 'sand-addon.json'), '{}')
  await plugin(join(user, 'git', 'ui', 'branch'), '@sand/branch')
  await Bun.write(join(user, 'git', 'sand-addon-fault.json'), JSON.stringify({ build: 'broken', error: 'it failed', at: 1 }))
  const folders = [{ dir: user, builtin: false }]

  expect(await discover(folders, [], 'broken')).toEqual([])
  expect((await discover(folders, [], 'newer')).map(({ id, addon }) => [id, addon])).toEqual([['branch', 'git']])
})

test('webTier maps bare defer to workspace and defer:<group> to that group', async () => {
  const builtins = root()
  await Bun.write(join(builtins, 'a', 'package.json'), JSON.stringify({ name: '@sand/a', sand: { web: './index.ts' } }))
  await Bun.write(join(builtins, 'b', 'package.json'), JSON.stringify({ name: '@sand/b', sand: { web: './index.ts', webTier: 'defer' } }))
  await Bun.write(join(builtins, 'c', 'package.json'), JSON.stringify({ name: '@sand/c', sand: { web: './index.ts', webTier: 'defer:settings' } }))

  const found = await discover([{ dir: builtins, builtin: true }], [], 'test')
  expect(found.map(({ id, defer }) => [id, defer]).sort()).toEqual([
    ['a', undefined],
    ['b', 'workspace'],
    ['c', 'settings'],
  ])
})

test('deferredExtensions loads only requested groups and caches completed loads', async () => {
  const app = createApp()
  const mounted: string[] = []
  const loads: string[] = []
  const pluginOf = (name: string) => definePlugin({ name, apply: () => void mounted.push(name) })

  mountExtensions(
    app,
    [
      { id: 'eager', builtin: true, plugin: pluginOf('eager') },
      { id: 'settings-a', builtin: true, defer: 'settings' },
      { id: 'files-a', builtin: true, defer: 'files' },
    ],
    {
      settings: async () => {
        loads.push('settings')
        return { plugins: { 'settings-a': pluginOf('settings-a') } }
      },
      files: async () => {
        loads.push('files')
        return { plugins: { 'files-a': pluginOf('files-a') } }
      },
    },
    '',
  )

  await app.settled()
  expect(mounted).toEqual(['eager'])
  const deferred = app.get(deferredExtensions)!
  await deferred.load('settings')
  await deferred.load('settings')
  await app.settled()
  expect(loads).toEqual(['settings'])
  expect(mounted).toEqual(['eager', 'settings-a'])

  await deferred.load()
  await app.settled()
  expect(loads).toEqual(['settings', 'files'])
  expect(mounted).toEqual(['eager', 'settings-a', 'files-a'])
  await app.dispose()
})

test('deferredExtensions is available when eager plugins mount', async () => {
  const app = createApp()
  const mounted: string[] = []
  const pluginOf = (name: string) => definePlugin({ name, apply: () => void mounted.push(name) })
  const shellLike = definePlugin({
    name: 'shell-like',
    apply(ctx) {
      mounted.push('shell-like')
      void ctx.get(deferredExtensions)?.load(['chat', 'panel'])
    },
  })

  mountExtensions(
    app,
    [
      { id: 'shell-like', builtin: true, plugin: shellLike },
      { id: 'chat-a', builtin: true, defer: 'chat' },
      { id: 'panel-a', builtin: true, defer: 'panel' },
      { id: 'settings-a', builtin: true, defer: 'settings' },
    ],
    {
      chat: async () => ({ plugins: { 'chat-a': pluginOf('chat-a') } }),
      panel: async () => ({ plugins: { 'panel-a': pluginOf('panel-a') } }),
      settings: async () => ({ plugins: { 'settings-a': pluginOf('settings-a') } }),
    },
    '',
  )

  await app.settled()
  expect(mounted).toEqual(['shell-like', 'chat-a', 'panel-a'])
  await app.dispose()
})
