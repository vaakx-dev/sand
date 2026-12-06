import { expect, test } from 'bun:test'
import { join, resolve } from 'node:path'
import { startSand } from '../src'

const fake = [{ id: 'fake', api: 'anthropic' as const, models: ['m'], replies: [] }]

test('folders stub seeds saved folders and supports add, copy, update, remove, and root', async () => {
  const sand = await startSand(fake, { folders: [{ id: 'app', path: join('work', 'app') }] })
  try {
    const initial = sand.folders.list()
    expect(initial.device).toBe('test')
    expect(initial.home).toBe(sand.home)
    expect(initial.folders).toEqual([{ id: 'app', name: 'app', folders: { test: resolve('work', 'app') } }])

    const added = await sand.folders.add({ name: 'docs', folder: join(sand.home, 'docs') })
    expect(sand.folders.get(added.id)).toEqual({ id: added.id, name: 'docs', folders: { test: resolve(sand.home, 'docs') } })

    const copied = await sand.folders.add({ copyOf: added.id, pc: 'laptop', folder: join(sand.home, 'laptop-docs') })
    expect(copied.folders).toEqual({ test: resolve(sand.home, 'docs'), laptop: resolve(sand.home, 'laptop-docs') })

    const updated = await sand.folders.update({ id: added.id, pinned: true, name: 'handbook' })
    expect(updated.name).toBe('handbook')
    expect(updated.pinned).toBe(true)

    const trimmed = await sand.folders.remove({ id: added.id, pc: 'laptop' })
    expect(trimmed).toEqual({ id: added.id, name: 'handbook', pinned: true, folders: { test: resolve(sand.home, 'docs') } })

    const removed = await sand.folders.remove({ id: added.id })
    expect(removed).toEqual({ id: added.id, removed: true })
    expect(sand.folders.get(added.id)).toBeUndefined()

    const nextRoot = join(sand.home, 'workspace')
    expect(await sand.folders.root({ folder: nextRoot })).toEqual({ root: resolve(nextRoot) })
    expect(sand.folders.list().root).toBe(resolve(nextRoot))
  } finally {
    await sand.stop()
  }
})
