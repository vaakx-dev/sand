import { stat } from 'node:fs/promises'

const STAT_CONCURRENCY = 64

interface Listed {
  path: string
  size: number
  mtimeMs: number
  stamp: string
}

async function mapConcurrent<T, U>(items: readonly T[], limit: number, work: (item: T) => Promise<U>, signal?: AbortSignal): Promise<U[]> {
  if (!items.length || signal?.aborted) return []
  const results = new Array<U>(items.length)
  let next = 0
  const run = async () => {
    while (next < items.length && !signal?.aborted) {
      const index = next++
      results[index] = await work(items[index]!)
    }
  }
  const workers = Math.min(Math.max(1, limit), items.length)
  await Promise.all(Array.from({ length: workers }, run))
  if (!signal?.aborted) return results
  const completed: U[] = []
  for (let index = 0; index < results.length; index++) {
    if (index in results) completed.push(results[index]!)
  }
  return completed
}

const findFiles = (folder: string, pattern: string) =>
  Array.fromAsync(new Bun.Glob(pattern).scan({ cwd: folder, absolute: true, onlyFiles: true })).catch((): string[] => [])

const listedOf = async (path: string): Promise<Listed[]> => {
  const found = await stat(path).catch(() => undefined)
  return found ? [{ path, size: found.size, mtimeMs: found.mtimeMs, stamp: `${found.size}:${found.mtimeMs}` }] : []
}

const listFiles = async (folder: string, pattern: string, signal?: AbortSignal): Promise<Listed[]> => {
  if (signal?.aborted) return []
  const paths = await findFiles(folder, pattern)
  if (signal?.aborted) return []
  return (await mapConcurrent(paths, STAT_CONCURRENCY, listedOf, signal)).flat()
}

export { findFiles, listFiles, mapConcurrent, STAT_CONCURRENCY, type Listed }
