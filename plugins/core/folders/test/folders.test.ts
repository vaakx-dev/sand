import {
  folderAdd,
  folderList,
  folderRemove,
  folderRoot,
  folderUpdate,
  helloFolders,
  runtimeFolderAdd,
  runtimeFolderList,
  runtimeFolderRemove,
  runtimeFolderRoot,
  runtimeFolderUpdate,
} from '@sand/folders/contract'
import { startSand, type Sand } from '@sand/harness'
import { createHandlers } from '@sand/host-hub/contract'
import { hostChannel } from '@sand/host-runtimes/contract'
import { afterEach, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createFolderStore } from '../src/store'

let sand: Sand | undefined
const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  await sand?.stop()
  sand = undefined
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

test('createFolderStore handles CRUD, cross-PC folder map, pinning/archiving, root and persistence', async () => {
  const home = makeTempDir('sand-folders-home-')
  const rootDir = makeTempDir('sand-folders-root-')
  const repoPath = makeTempDir('sand-folders-repo-')
  const snapshots: number[] = []

  const store = await createFolderStore({
    home,
    device: 'pc-a',
    onChange: list => snapshots.push(list.folders.length),
  })

  expect((await store.root({ folder: rootDir })).root).toBe(resolve(rootDir))
  expect((await store.root()).root).toBe(resolve(rootDir))

  const created = await store.add({ name: 'Alpha', git: true })
  const expectedAlphaPath = join(resolve(rootDir), 'Alpha')
  expect(created).toMatchObject({ name: 'Alpha', folders: { 'pc-a': expectedAlphaPath } })
  expect(existsSync(join(expectedAlphaPath, '.git'))).toBe(true)

  const copied = await store.add({ copyOf: created.id, pc: 'pc-b', folder: repoPath, icon: 'code' })
  expect(copied.id).toBe(created.id)
  expect(copied.folders).toEqual({ 'pc-a': expectedAlphaPath, 'pc-b': resolve(repoPath) })
  expect(copied.icon).toBe('code')

  const pinned = await store.update({ id: created.id, name: 'Alpha Core', pinned: true })
  expect(pinned).toMatchObject({ name: 'Alpha Core', pinned: true, archived: false })

  const archived = await store.update({ id: created.id, archived: true })
  expect(archived).toMatchObject({ pinned: false, archived: true })

  const reloaded = await createFolderStore({ home, device: 'pc-a' })
  expect(reloaded.get(created.id)).toEqual(archived)
  expect(reloaded.list().root).toBe(resolve(rootDir))

  const afterPcRemove = await store.remove({ id: created.id, pc: 'pc-b' })
  expect('removed' in afterPcRemove).toBe(false)
  if (!('removed' in afterPcRemove)) {
    expect(afterPcRemove.folders).toEqual({ 'pc-a': expectedAlphaPath })
  }

  const afterLastRemove = await store.remove({ id: created.id, pc: 'pc-a' })
  expect(afterLastRemove).toEqual({ id: created.id, removed: true })
  expect(store.list().folders).toEqual([])
  expect(snapshots.length).toBeGreaterThanOrEqual(5)
})

test('folders runtime plugin serves wire requests and helloFolders', async () => {
  const repoPath = makeTempDir('sand-folders-wire-')
  sand = await startSand([{ id: 'fake', models: ['m'], replies: [] }], { plugins: ['core/folders'] })

  expect(sand.hello(helloFolders)?.folders).toEqual([])

  const added = await sand.ask(folderAdd, { folder: repoPath, name: 'Workspace' })
  expect(added.name).toBe('Workspace')
  expect(Object.values(added.folders)).toEqual([resolve(repoPath)])

  const listed = await sand.ask(folderList, {})
  expect(listed.folders).toEqual([added])

  const updated = await sand.ask(folderUpdate, { id: added.id, pinned: true, icon: 'briefcase' })
  expect(updated).toMatchObject({ id: added.id, pinned: true, icon: 'briefcase' })

  const customRoot = makeTempDir('sand-folders-custom-root-')
  expect((await sand.ask(folderRoot, { folder: customRoot })).root).toBe(resolve(customRoot))

  expect(await sand.ask(folderRemove, { id: added.id })).toEqual({ id: added.id, removed: true })
  expect((await sand.ask(folderList, {})).folders).toEqual([])
})

test('folders runtime plugin forwards calls to host over hostChannel with runtime caller', async () => {
  const hostHome = makeTempDir('sand-folders-host-')
  const repoPath = makeTempDir('sand-folders-host-repo-')
  const customRoot = makeTempDir('sand-folders-host-root-')
  const hostStore = await createFolderStore({ home: hostHome, device: 'pc-host' })
  const host = createHandlers()

  host.handle(folderList, () => hostStore.list())
  host.handle(runtimeFolderList, () => hostStore.list())
  host.handle(runtimeFolderAdd, input => hostStore.add(input))
  host.handle(runtimeFolderUpdate, input => hostStore.update(input))
  host.handle(runtimeFolderRemove, input => hostStore.remove(input))
  host.handle(runtimeFolderRoot, input => hostStore.root(input))

  sand = await startSand([{ id: 'fake', models: ['m'], replies: [] }], { plugins: ['core/folders'] })
  const runtimeCaller = { device: 'runtime-1', kind: 'runtime' as const }
  sand.app.provide(hostChannel, {
    call: (request, input) => host.ask(request, input, runtimeCaller),
    ask: host.ask,
    on: () => () => {},
  })

  const added = await sand.ask(folderAdd, { folder: repoPath, name: 'Host Workspace' })
  expect(added.name).toBe('Host Workspace')
  expect(hostStore.get(added.id)?.name).toBe('Host Workspace')
  expect((await sand.ask(folderList, {})).folders).toEqual([added])

  const updated = await sand.ask(folderUpdate, { id: added.id, pinned: true, icon: 'folder' })
  expect(updated).toMatchObject({ id: added.id, pinned: true, icon: 'folder' })
  expect(hostStore.get(added.id)?.pinned).toBe(true)

  expect((await sand.ask(folderRoot, { folder: customRoot })).root).toBe(resolve(customRoot))
  expect((await hostStore.root()).root).toBe(resolve(customRoot))

  expect(await sand.ask(folderRemove, { id: added.id })).toEqual({ id: added.id, removed: true })
  expect(hostStore.list().folders).toEqual([])
  expect((await sand.ask(folderList, {})).folders).toEqual([])

  expect((await host.ask(folderList, {}, { device: 'page', kind: 'browser' })).folders).toEqual([])
  await expect(host.ask(folderList, {}, runtimeCaller)).rejects.toThrow("A runtime can't ask for folder.list")
})
