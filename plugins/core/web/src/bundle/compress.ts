import { promisify } from 'node:util'
import { brotliCompress, constants, gzip } from 'node:zlib'
import type { Encoding } from '../page/encoding'

type CompressionLevel = 'fast' | 'high'

interface EncodedCache {
  read(encoding: Encoding): Promise<Uint8Array<ArrayBuffer>>
  warm(): Promise<void>
}

const BROTLI_QUALITY: Record<CompressionLevel, number> = { fast: 5, high: 10 }
const GZIP_LEVEL: Record<CompressionLevel, number> = { fast: 6, high: 9 }

const brotli = promisify(brotliCompress)
const gzipped = promisify(gzip)

const encode = async (source: Uint8Array, encoding: Encoding, level: CompressionLevel = 'fast'): Promise<Uint8Array<ArrayBuffer>> => {
  if (encoding === 'br') {
    const compressed = await brotli(source, {
      params: {
        [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
        [constants.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY[level],
        [constants.BROTLI_PARAM_SIZE_HINT]: source.length,
      },
    })
    return new Uint8Array(compressed)
  }
  return new Uint8Array(await gzipped(source, { level: GZIP_LEVEL[level] }))
}

const createEncodedCache = (
  source: Uint8Array,
  level: CompressionLevel = 'fast',
  precomputed?: Partial<Record<Encoding, Uint8Array<ArrayBuffer>>>,
): EncodedCache => {
  const pending = new Map<Encoding, Promise<Uint8Array<ArrayBuffer>>>()
  if (precomputed) {
    for (const [encoding, data] of Object.entries(precomputed) as [Encoding, Uint8Array<ArrayBuffer>][]) {
      if (data) pending.set(encoding, Promise.resolve(data))
    }
  }

  const read = (encoding: Encoding) => {
    const cached = pending.get(encoding)
    if (cached) return cached
    const work = encode(source, encoding, level).catch(error => {
      pending.delete(encoding)
      throw error
    })
    pending.set(encoding, work)
    return work
  }

  const warm = async () => {
    await Promise.all([read('br'), read('gzip')])
  }

  return { read, warm }
}

export { createEncodedCache, encode, type CompressionLevel, type EncodedCache }
