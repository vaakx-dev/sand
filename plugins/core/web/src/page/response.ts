import { createEncodedCache, type EncodedCache } from '../bundle/compress'
import { pickEncoding } from './encoding'

interface CachedPayload {
  source: string
  body: Uint8Array<ArrayBuffer>
  etag: string
  encoded: EncodedCache
}

const encoder = new TextEncoder()

const tagOf = (body: Uint8Array) => `W/"${Bun.hash(body).toString(36)}"`

const stripWeak = (tag: string) => tag.replace(/^W\//, '')

const matchesTag = (header: string | null, etag: string) => {
  if (!header) return false
  if (header.trim() === '*') return true
  const target = stripWeak(etag)
  return header.split(',').some(part => stripWeak(part.trim()) === target)
}

const mergeVary = (existing: string | undefined) => {
  if (!existing) return 'accept-encoding'
  const parts = existing.split(',').map(part => part.trim().toLowerCase())
  return parts.includes('accept-encoding') ? existing : `${existing}, accept-encoding`
}

const createPayload = (source: string): CachedPayload => {
  const body = encoder.encode(source)
  return { source, body, etag: tagOf(body), encoded: createEncodedCache(body) }
}

const respondWith = async (payload: CachedPayload, request: Request | undefined, baseHeaders: Record<string, string>) => {
  const vary = mergeVary(baseHeaders.vary)
  const common = { ...baseHeaders, etag: payload.etag, vary }
  if (request && matchesTag(request.headers.get('if-none-match'), payload.etag)) {
    return new Response(null, { status: 304, headers: common })
  }
  const encoding = request ? pickEncoding(request.headers.get('accept-encoding')) : undefined
  if (!encoding) return new Response(payload.body, { headers: common })
  return new Response(await payload.encoded.read(encoding), { headers: { ...common, 'content-encoding': encoding } })
}

const createTextCache = () => {
  let latest: CachedPayload | undefined
  return (source: string, request: Request | undefined, baseHeaders: Record<string, string>) => {
    if (!latest || latest.source !== source) latest = createPayload(source)
    return respondWith(latest, request, baseHeaders)
  }
}

export { createPayload, createTextCache, respondWith, type CachedPayload }
