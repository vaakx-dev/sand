import type { Bots } from '@sand/bots/contract'
import { mkdir, readdir, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import type { BotEpisode, BotMemory, BotMemoryDoc, BotMemoryDreamResult, BotMemoryWriteResult } from './contract'
import type { Distiller } from './dream'

interface StoreOptions {
  bots: Bots
  distill: Distiller
  now?: () => number
  onChange?: (bot: string) => void
  onError?: (error: unknown) => void
}

interface BotMemoryStore extends BotMemory {
  dreamAll(signal?: AbortSignal): Promise<number>
}

interface DreamMeta {
  lastDream: number
}

const EPISODE_FILE = /^\d{4}-\d{2}-\d{2}\.md$/

const pad = (value: number) => String(value).padStart(2, '0')

function dateKey(at: Date): string {
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`
}

function timeStamp(at: Date): string {
  return `${pad(at.getHours())}:${pad(at.getMinutes())}`
}

function etagOf(content: string): string {
  return new Bun.CryptoHasher('sha256').update(content).digest('hex')
}

function memoryPaths(folder: string) {
  const root = join(folder, 'memory')
  return {
    root,
    memory: join(root, 'MEMORY.md'),
    episodes: join(root, 'episodes'),
    archive: join(root, 'archive'),
    dream: join(root, 'dream.json'),
  }
}

async function readText(path: string): Promise<string> {
  const file = Bun.file(path)
  return (await file.exists()) ? file.text() : ''
}

async function readLastDream(path: string): Promise<number | undefined> {
  const file = Bun.file(path)
  if (!(await file.exists())) return undefined
  try {
    const parsed = (await file.json()) as Partial<DreamMeta>
    return typeof parsed.lastDream === 'number' ? parsed.lastDream : undefined
  } catch {
    return undefined
  }
}

async function listEpisodes(dir: string): Promise<BotEpisode[]> {
  let names: string[]
  try {
    names = await readdir(dir)
  } catch {
    return []
  }
  const files = names.filter(name => EPISODE_FILE.test(name)).sort((first, second) => second.localeCompare(first))
  return Promise.all(
    files.map(async file => ({
      date: file.slice(0, -3),
      text: await readText(join(dir, file)),
    })),
  )
}

async function ensureDir(path: string): Promise<void> {
  try {
    await mkdir(path, { recursive: true })
  } catch (error) {
    if ((error as { code?: string }).code !== 'EEXIST') throw error
  }
}

async function archiveEpisode(episodesDir: string, archiveDir: string, episode: BotEpisode): Promise<void> {
  await ensureDir(archiveDir)
  const source = join(episodesDir, `${episode.date}.md`)
  const target = join(archiveDir, `${episode.date}.md`)
  const existing = Bun.file(target)
  if (await existing.exists()) {
    const prior = (await existing.text()).trimEnd()
    const merged = prior ? `${prior}\n${episode.text.trimStart()}` : episode.text
    await Bun.write(target, merged.endsWith('\n') ? merged : `${merged}\n`)
    await unlink(source)
    return
  }
  await rename(source, target)
}

function createBotMemoryStore({ bots, distill, now = Date.now, onChange, onError }: StoreOptions): BotMemoryStore {
  const queues = new Map<string, Promise<unknown>>()

  function serialize<T>(bot: string, task: () => Promise<T>): Promise<T> {
    const previous = queues.get(bot) ?? Promise.resolve()
    const run = previous.then(task, task)
    const settled = run
      .then(
        () => undefined,
        () => undefined,
      )
      .finally(() => {
        if (queues.get(bot) === settled) queues.delete(bot)
      })
    queues.set(bot, settled)
    return run
  }

  function folderOf(bot: string): string {
    if (!bots.get(bot)) throw new Error(`No bot ${bot}`)
    return bots.folder(bot)
  }

  async function read(bot: string): Promise<BotMemoryDoc> {
    const paths = memoryPaths(folderOf(bot))
    const [content, episodes, lastDream] = await Promise.all([
      readText(paths.memory),
      listEpisodes(paths.episodes),
      readLastDream(paths.dream),
    ])
    return {
      content,
      etag: etagOf(content),
      episodes,
      ...(lastDream !== undefined && { lastDream }),
    }
  }

  function write(bot: string, content: string, etag?: string): Promise<BotMemoryWriteResult> {
    return serialize(bot, async () => {
      const paths = memoryPaths(folderOf(bot))
      const current = await readText(paths.memory)
      if (etag !== undefined && etagOf(current) !== etag) {
        throw new Error('Memory changed while you were editing. Reload and try again.')
      }
      await ensureDir(paths.root)
      await Bun.write(paths.memory, content)
      onChange?.(bot)
      return { etag: etagOf(content) }
    })
  }

  function appendEpisode(bot: string, entry: string, at = new Date()): Promise<BotEpisode> {
    const cleaned = entry.trim()
    if (!cleaned) throw new Error('Episode entry cannot be empty')
    return serialize(bot, async () => {
      const paths = memoryPaths(folderOf(bot))
      const date = dateKey(at)
      const file = join(paths.episodes, `${date}.md`)
      const line = `- ${timeStamp(at)} ${cleaned}`
      await ensureDir(paths.episodes)
      const prior = (await readText(file)).trimEnd()
      const text = prior ? `${prior}\n${line}\n` : `${line}\n`
      await Bun.write(file, text)
      onChange?.(bot)
      return { date, text }
    })
  }

  function dream(bot: string, signal?: AbortSignal): Promise<BotMemoryDreamResult> {
    return serialize(bot, async () => {
      const paths = memoryPaths(folderOf(bot))
      const episodes = await listEpisodes(paths.episodes)
      if (!episodes.length) return { archived: 0 }
      const current = await readText(paths.memory)
      const updated = await distill({ bot, current, episodes, signal })
      await ensureDir(paths.root)
      await Bun.write(paths.memory, updated)
      for (const episode of episodes) {
        await archiveEpisode(paths.episodes, paths.archive, episode)
      }
      const meta: DreamMeta = { lastDream: now() }
      await Bun.write(paths.dream, JSON.stringify(meta, null, 2))
      onChange?.(bot)
      return { archived: episodes.length }
    })
  }

  async function dreamAll(signal?: AbortSignal): Promise<number> {
    let total = 0
    for (const bot of bots.list()) {
      if (signal?.aborted) break
      try {
        const result = await dream(bot.id, signal)
        total += result.archived
      } catch (error) {
        onError?.(error)
      }
    }
    return total
  }

  return { read, write, appendEpisode, dream, dreamAll }
}

export { createBotMemoryStore, dateKey, etagOf, timeStamp, type BotMemoryStore, type StoreOptions }
