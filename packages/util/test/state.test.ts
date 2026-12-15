import { expect, test } from 'bun:test'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { createPrivateJson, jsonStore, readState, writePrivateAtomic, writePrivateJson } from '../src/fs'

const DAMAGED = /^drafts\.json\.damaged-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/

const counted = (data: unknown) => z.object({ count: z.number() }).safeParse(data).data?.count

test('readState reads a good file and sets a damaged one aside with a timestamp so callers start from defaults', async () => {
  const home = await mkdtemp(join(tmpdir(), 'sand-state-'))
  try {
    const file = join(home, 'drafts.json')
    expect(await readState(file, counted)).toBeUndefined()

    await Bun.write(file, '{"count": 3}')
    expect(await readState(file, counted)).toBe(3)

    await Bun.write(file, '{"count": 3}x')
    expect(await readState(file, counted)).toBeUndefined()
    const [aside] = await readdir(home)
    expect(aside).toMatch(DAMAGED)
    expect(await Bun.file(join(home, aside!)).text()).toBe('{"count": 3}x')

    await Bun.write(file, '{"count": "three"}')
    expect(await readState(file, counted)).toBeUndefined()
    expect((await readdir(home)).every(name => DAMAGED.test(name))).toBe(true)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('concurrent creators agree on one complete private record', async () => {
  const home = await mkdtemp(join(tmpdir(), 'sand-private-'))
  try {
    const file = join(home, 'identity.json')
    const candidates = Array.from({ length: 4 }, () => ({ id: crypto.randomUUID() }))
    const created = await Promise.all(candidates.map(candidate => createPrivateJson(file, candidate)))
    expect(created.filter(Boolean)).toHaveLength(1)
    expect(await Bun.file(file).json()).toEqual(candidates[created.indexOf(true)])
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('concurrent writePrivateJson calls to the same path leave valid JSON and no temp files', async () => {
  const home = await mkdtemp(join(tmpdir(), 'sand-private-'))
  try {
    const file = join(home, 'server.json')
    await Promise.all(Array.from({ length: 12 }, (_, count) => writePrivateJson(file, { count })))
    const saved = JSON.parse(await Bun.file(file).text())
    expect(typeof saved.count).toBe('number')
    expect(await readdir(home)).toEqual(['server.json'])
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('writePrivateAtomic replaces binary payloads atomically without leaving temp files', async () => {
  const home = await mkdtemp(join(tmpdir(), 'sand-private-bin-'))
  try {
    const file = join(home, 'secret.bin')
    const payload = new Uint8Array([1, 2, 3, 4, 255])
    await writePrivateAtomic(file, payload)
    expect(new Uint8Array(await Bun.file(file).arrayBuffer())).toEqual(payload)
    expect(await readdir(home)).toEqual(['secret.bin'])
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('jsonStore creates missing folders, serializes writes in order, and falls back on missing or damaged files', async () => {
  const home = await mkdtemp(join(tmpdir(), 'sand-json-store-'))
  try {
    const file = join(home, 'nested', 'state.json')
    const store = jsonStore<{ count: number }>(file, {
      parse: data => z.object({ count: z.number() }).safeParse(data).data,
      fallback: () => ({ count: 0 }),
    })

    expect(await store.read()).toEqual({ count: 0 })
    await Promise.all([store.write({ count: 1 }), store.write({ count: 2 }), store.write({ count: 3 })])
    expect(await store.read()).toEqual({ count: 3 })

    await Bun.write(file, '{broken')
    expect(await store.read()).toEqual({ count: 0 })
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
