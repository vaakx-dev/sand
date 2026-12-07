import { mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { serial } from '../async/serial'
import { writePrivateJson } from './private'
import { writeAtomic } from './replace'
import { readState } from './state'

type StoreVisibility = 'private' | 'public'

interface JsonStoreOptions<T> {
  parse: (data: unknown) => T | undefined
  fallback: () => T
  visibility?: StoreVisibility
}

interface JsonStore<T> {
  read(): Promise<T>
  write(value: T): Promise<void>
}

function jsonStore<T>(file: string, { parse, fallback, visibility = 'private' }: JsonStoreOptions<T>): JsonStore<T> {
  const queue = serial()

  const persist = async (value: T) => {
    await mkdir(dirname(file), { recursive: true })
    if (visibility === 'public') await writeAtomic(file, `${JSON.stringify(value, null, 2)}\n`)
    else await writePrivateJson(file, value)
  }

  return {
    read: async () => (await readState(file, parse)) ?? fallback(),
    write: value => queue(() => persist(value)),
  }
}

export { jsonStore, type JsonStore, type JsonStoreOptions, type StoreVisibility }
