import { promisify } from 'node:util'
import { brotliCompress, constants, gzip } from 'node:zlib'
import type { Encoding } from '../page/encoding'

interface EncodedCache {
  read(encoding: Encoding): Promise<Uint8Array<ArrayBuffer>>
  warm(): Promise<void>
  optimizeBrotli(): Promise<void>
}

const FAST_QUALITY = 5
const ARCHIVE_QUALITY = 10
const GZIP_LEVEL = 6

const brotli = promisify(brotliCompress)
const gzipped = promisify(gzip)

const encode = async (source: Uint8Array, encoding: Encoding, quality = FAST_QUALITY): Promise<Uint8Array<ArrayBuffer>> => {
  if (encoding === 'br') {
    const compressed = await brotli(source, {
      params: {
        [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
        [constants.BROTLI_PARAM_QUALITY]: quality,
        [constants.BROTLI_PARAM_SIZE_HINT]: source.length,
      },
    })
    return new Uint8Array(compressed)
  }
  return new Uint8Array(await gzipped(source, { level: GZIP_LEVEL }))
}

const createEncodedCache = (
  source: Uint8Array,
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
    const work = encode(source, encoding).catch(error => {
      pending.delete(encoding)
      throw error
    })
    pending.set(encoding, work)
    return work
  }

  const warm = async () => {
    await Promise.all([read('br'), read('gzip')])
  }

  const optimizeBrotli = async () => {
    const current = await read('br')
    const smaller = await encode(source, 'br', ARCHIVE_QUALITY)
    if (smaller.length < current.length) pending.set('br', Promise.resolve(smaller))
  }

  return { read, warm, optimizeBrotli }
}

export { createEncodedCache, encode, type EncodedCache }
