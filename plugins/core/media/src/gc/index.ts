import { isMissing } from '@sand/util/fs'
import { opendir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { MediaUsage } from '../contract'
import { isHash } from '../store'

export type Providers = Set<MediaUsage>

const day = 86_400_000
const startDelay = 60_000
const checkEvery = 3_600_000

const hashOf = (name: string) => name.slice(0, name.indexOf('.'))

function missing(error: unknown) {
  if (!isMissing(error)) throw error
  return undefined
}

async function* files(folder: string) {
  let deadline = performance.now() + 4
  const directory = await opendir(folder).catch(missing)
  if (!directory) return
  for await (const file of directory) {
    if (performance.now() >= deadline) {
      await Bun.sleep(0)
      deadline = performance.now() + 4
    }
    if (file.isFile()) yield file.name
  }
}

export async function collect(folder: string, providers: Providers, signal: AbortSignal) {
  const marker = join(folder, '.collected')
  const cutoff = Date.now() - day
  const last = await stat(marker).catch(missing)
  if (!providers.size || (last && last.mtimeMs > cutoff)) return
  const sources = [...providers]
  const checks = await Promise.all(sources.map(provider => provider(signal)))
  const stopped = () => signal.aborted || sources.length !== providers.size || sources.some(source => !providers.has(source))
  if (stopped()) return
  const present = new Set<string>()
  for await (const name of files(folder)) {
    if (stopped()) return
    const hash = hashOf(name)
    if (!isHash(hash)) continue
    const path = join(folder, name)
    const temporary = name.endsWith('.tmp')
    const kept = () => !temporary && checks.some(check => check(hash))
    if (!kept()) {
      const info = await stat(path).catch(missing)
      if (!info) continue
      if (stopped()) return
      if (info.mtimeMs < cutoff && !kept()) {
        await rm(path, { force: true })
        continue
      }
    }
    if (!temporary) present.add(hash)
  }
  const sized = join(folder, 'sized')
  for await (const name of files(sized)) {
    if (stopped()) return
    if (!present.has(hashOf(name))) await rm(join(sized, name), { force: true })
  }
  if (!stopped()) await Bun.write(marker, String(Date.now()))
}

export const scheduleCollect = (folder: string, providers: Providers, report: (error: unknown) => void) => {
  const controller = new AbortController()
  let busy = false
  const run = () => {
    if (busy) return
    busy = true
    void collect(folder, providers, controller.signal)
      .catch(report)
      .finally(() => (busy = false))
  }
  let interval: Timer | undefined
  const start = setTimeout(() => {
    run()
    interval = setInterval(run, checkEvery).unref()
  }, startDelay).unref()
  return () => {
    controller.abort()
    clearTimeout(start)
    clearInterval(interval)
  }
}
