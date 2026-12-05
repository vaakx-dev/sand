import { expandHome } from '@sand/util/fs'
import type { KindContext } from '../contract'

const fetchTimeoutMs = 30_000
const MOST_BYTES = 2 * 1024 * 1024

const tooBig = (source: string) => new Error(`${source} is over ${MOST_BYTES / 1024 / 1024} MB, too big to watch`)

const cappedBytes = async (body: ReadableStream<Uint8Array>, source: string) => {
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of body) {
    size += chunk.byteLength
    if (size > MOST_BYTES) throw tooBig(source)
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

export const poll = (minutes: number, { signal, fail }: KindContext, check: () => Promise<void>) => {
  let timer: Timer | undefined
  const run = async () => {
    try {
      await check()
    } catch (error) {
      if (!signal.aborted) fail(error)
    }
    if (!signal.aborted) timer = setTimeout(run, minutes * 60_000)
  }
  signal.addEventListener('abort', () => clearTimeout(timer))
  void run()
}

export const fetchText = async (url: string, signal: AbortSignal, headers?: Record<string, string>) => {
  const response = await fetch(url, { headers, signal: AbortSignal.any([signal, AbortSignal.timeout(fetchTimeoutMs)]) })
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  if (Number(response.headers.get('content-length')) > MOST_BYTES) throw tooBig(url)
  return response.body ? new TextDecoder().decode(await cappedBytes(response.body, url)) : ''
}

export const fileText = async (path: string) => {
  const file = Bun.file(expandHome(path))
  if (file.size > MOST_BYTES) throw tooBig(path)
  return file.text()
}
