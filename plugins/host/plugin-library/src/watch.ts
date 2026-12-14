import type { HostOptions } from '@sand/host-daemon/contract'
import type { Runtimes } from '@sand/host-runtimes/contract'
import { existsSync, watch } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const debounce = 1000

const ignored = (filename: string) => filename.split(/[\\/]/).some(part => part === 'node_modules' || part.startsWith('.'))

export const watchPluginFiles = (options: HostOptions, runtimes: Runtimes) => {
  if (!options.watch) return
  const repo = resolve(dirname(options.main), '..', '..', '..')
  const folders = [join(repo, 'plugins'), join(repo, 'packages'), join(options.home, 'plugins')].filter(existsSync)
  let timer: Timer | undefined
  const changed = (filename: string | null) => {
    if (filename && ignored(filename)) return
    clearTimeout(timer)
    timer = setTimeout(() => {
      console.log('plugin files changed; starting a fresh runtime')
      void runtimes.swap('watch')
    }, debounce)
  }
  const watchers = folders.map(folder => watch(folder, { recursive: true }, (_, filename) => changed(filename)))
  for (const watcher of watchers) watcher.on('error', () => {})
  return () => {
    clearTimeout(timer)
    for (const watcher of watchers) watcher.close()
  }
}
