import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { ReloadEpoch } from '../contract'

const EPOCH_FILE = 'reload-epoch'

const readCounter = (path: string): number => {
  try {
    const parsed = Number.parseInt(readFileSync(path, 'utf8').trim(), 10)
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0
  } catch {
    return 0
  }
}

const writeCounter = (path: string, value: number) => {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.${Bun.randomUUIDv7()}.tmp`
  writeFileSync(tmp, `${value}\n`)
  renameSync(tmp, path)
}

export const createReloadEpoch = (home: string, bootId = Bun.randomUUIDv7()): ReloadEpoch => {
  const file = join(home, EPOCH_FILE)
  let counter = readCounter(file)
  return {
    current: () => `${counter}:${bootId}`,
    async bump() {
      counter += 1
      writeCounter(file, counter)
      return `${counter}:${bootId}`
    },
  }
}
