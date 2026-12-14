import { upstreamUrl } from '@sand/boot'
import { connectionLog } from '@sand/host-hub/contract'
import type { Runtimes } from '@sand/host-runtimes/contract'
import { textReply } from '@sand/util/host'
import { EdgeCache } from './cache'
import type { RouteCaller } from './contract'

const hopByHop = new Set(['connection', 'keep-alive', 'upgrade', 'transfer-encoding', 'host'])
const credentials = new Set(['authorization', 'cookie'])
const bodiless = new Set(['GET', 'HEAD'])
const waitForRuntime = 8_000

const requestHeaders = (headers: Headers) => {
  const copy = new Headers()
  headers.forEach((value, key) => {
    if (!hopByHop.has(key) && !credentials.has(key)) copy.set(key, value)
  })
  return copy
}

const responseHeaders = (headers: Headers, secret: string) => {
  const copy = new Headers()
  headers.forEach((value, key) => {
    if (!hopByHop.has(key) && !value.includes(secret)) copy.append(key, value)
  })
  return copy
}

export const createProxy = (runtimes: Runtimes) => {
  const edgeCache = new EdgeCache()

  return async (request: Request, caller: RouteCaller | undefined) => {
    const url = new URL(request.url)
    const cached = edgeCache.match(url, request)
    if (cached) return cached
    const runtime = runtimes.current() ?? (await runtimes.wait(waitForRuntime))
    if (!runtime) {
      connectionLog('gateway.runtime.timeout', { timeoutMs: waitForRuntime })
      return textReply('sand is starting, try again in a moment', 503, { 'retry-after': '2' })
    }
    try {
      const upstream = await fetch(upstreamUrl(runtime.url, url, runtime.secret, Boolean(caller), caller), {
        method: request.method,
        headers: requestHeaders(request.headers),
        body: bodiless.has(request.method) ? undefined : request.body,
        redirect: 'manual',
        decompress: false,
        signal: request.signal,
      })
      const headers = responseHeaders(upstream.headers, runtime.secret)
      const stored = await edgeCache.store(url, request, upstream, headers)
      if (stored) return stored
      return new Response(upstream.body, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers,
      })
    } catch {
      if (!request.signal.aborted) connectionLog('gateway.runtime.unavailable', { runtime: runtime.id, pid: runtime.pid })
      return textReply('the sand runtime is not answering', 502)
    }
  }
}

export type Proxy = ReturnType<typeof createProxy>
