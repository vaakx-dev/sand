interface CachedAsset {
  readonly body: Uint8Array<ArrayBuffer>
  readonly headers: [string, string][]
  readonly etag: string | undefined
}

const MAX_CACHE_BYTES = 24 * 1024 * 1024
const MAX_ENTRY_BYTES = 4 * 1024 * 1024
const IMMUTABLE_PATTERN = /(?:^|,)\s*immutable(?:\s*,|$)/i

function preferredEncoding(header: string | null) {
  if (!header) return 'identity'
  const lower = header.toLowerCase()
  if (lower.includes('br')) return 'br'
  if (lower.includes('gzip')) return 'gzip'
  if (lower.includes('deflate')) return 'deflate'
  return 'identity'
}

function cacheKey(url: URL, request: Request) {
  return `${url.pathname}${url.search}\0${preferredEncoding(request.headers.get('accept-encoding'))}`
}

function cacheableRequest(request: Request) {
  return (request.method === 'GET' || request.method === 'HEAD') && !request.headers.has('range')
}

function cacheableResponse(status: number, headers: Headers) {
  if (status !== 200) return false
  const control = headers.get('cache-control')
  if (!control || !IMMUTABLE_PATTERN.test(control)) return false
  const length = Number(headers.get('content-length'))
  return Number.isNaN(length) || length <= MAX_ENTRY_BYTES
}

function headerPairs(headers: Headers) {
  const pairs: [string, string][] = []
  headers.forEach((value, key) => pairs.push([key, value]))
  return pairs
}

function toResponse(entry: CachedAsset, request: Request) {
  const headers = new Headers(entry.headers)
  const tag = request.headers.get('if-none-match')
  if (entry.etag && tag && tag.trim() === entry.etag) return new Response(null, { status: 304, headers })
  return new Response(request.method === 'HEAD' ? null : entry.body, { status: 200, headers })
}

class EdgeCache {
  private readonly entries = new Map<string, CachedAsset>()
  private totalBytes = 0

  match(url: URL, request: Request) {
    if (!cacheableRequest(request)) return undefined
    const key = cacheKey(url, request)
    const entry = this.entries.get(key)
    if (!entry) return undefined
    this.entries.delete(key)
    this.entries.set(key, entry)
    return toResponse(entry, request)
  }

  async store(url: URL, request: Request, upstream: Response, headers: Headers) {
    if (request.method !== 'GET' || request.headers.has('range') || !cacheableResponse(upstream.status, headers)) return undefined
    const body = new Uint8Array(await upstream.arrayBuffer())
    if (body.byteLength > MAX_ENTRY_BYTES) {
      return new Response(body, { status: upstream.status, statusText: upstream.statusText, headers })
    }
    const key = cacheKey(url, request)
    const existing = this.entries.get(key)
    if (existing) {
      this.totalBytes -= existing.body.byteLength
      this.entries.delete(key)
    }
    this.evictFor(body.byteLength)
    const entry: CachedAsset = { body, headers: headerPairs(headers), etag: headers.get('etag') ?? undefined }
    this.entries.set(key, entry)
    this.totalBytes += body.byteLength
    return toResponse(entry, request)
  }

  private evictFor(incoming: number) {
    while (this.totalBytes + incoming > MAX_CACHE_BYTES && this.entries.size > 0) {
      const oldest = this.entries.keys().next().value
      if (oldest === undefined) break
      const removed = this.entries.get(oldest)
      this.entries.delete(oldest)
      if (removed) this.totalBytes -= removed.body.byteLength
    }
  }
}

export { EdgeCache }
