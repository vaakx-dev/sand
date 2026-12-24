import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { mediaHashesIn } from './page/media-url'

const VALID_ID = /^[\w-]+$/
const MEDIA_INDEX = 'media-hashes.txt'
const HASH_LINE = /^[a-f0-9]{64}$/

interface RenderStore {
  write(html: string): Promise<{ id: string; path: string }>
  read(id: string): Promise<string>
  mediaHashes(): Iterable<string>
}

function loadTrackedHashes(indexPath: string): Set<string> {
  if (!existsSync(indexPath)) return new Set()
  const lines = readFileSync(indexPath, 'utf8').split(/\r?\n/)
  return new Set(lines.filter(line => HASH_LINE.test(line)))
}

function renderStore(dir: string): RenderStore {
  const indexPath = join(dir, MEDIA_INDEX)
  const hashes = loadTrackedHashes(indexPath)
  const path = (id: string) => {
    if (!VALID_ID.test(id)) throw new Error(`Invalid render id: ${id}`)
    return join(dir, `${id}.html`)
  }
  return {
    async write(html) {
      const id = Bun.randomUUIDv7()
      const target = path(id)
      await Bun.write(target, html)
      const added = mediaHashesIn(html).filter(hash => !hashes.has(hash))
      if (added.length) {
        for (const hash of added) hashes.add(hash)
        await Bun.write(indexPath, `${[...hashes].join('\n')}\n`)
      }
      return { id, path: target }
    },
    async read(id) {
      const file = Bun.file(path(id))
      if (!(await file.exists())) throw new Error('This page is no longer saved on this PC')
      return file.text()
    },
    mediaHashes: () => hashes,
  }
}

export { renderStore, type RenderStore }
