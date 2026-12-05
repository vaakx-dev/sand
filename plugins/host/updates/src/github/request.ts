import { errorMessage } from '@sand/util'

interface CacheEntry<T> {
  etag: string
  value: T
}

type CachedResponse<T> =
  | { status: 'fresh'; value: T }
  | { status: 'not-modified'; value: T }
  | { status: 'not-found' }

class GithubError extends Error {}

function retryAt(headers: Headers) {
  const after = Number(headers.get('retry-after'))
  if (after > 0) return Date.now() + after * 1000
  const reset = Number(headers.get('x-ratelimit-reset'))
  if (reset > 0) return reset * 1000
}

function limited({ status, headers }: Response) {
  return status === 429 || (status === 403 && (headers.get('x-ratelimit-remaining') === '0' || headers.has('retry-after')))
}

function limitError(headers: Headers) {
  const at = retryAt(headers)
  const when = at ? `after ${new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'later'
  return new GithubError(`GitHub is limiting how often this network can ask it for updates; try again ${when}`)
}

function statusError(status: number, url: string) {
  return new GithubError(status >= 500 ? `GitHub is having trouble (HTTP ${status}); try again later` : `GitHub answered HTTP ${status} for ${url}`)
}

function failure(error: unknown, timeout: number) {
  if (error instanceof GithubError) return error
  if (error instanceof SyntaxError) return new GithubError('GitHub sent an answer sand could not read')
  if (error instanceof Error && error.name === 'TimeoutError') return new GithubError(`GitHub did not answer within ${Math.round(timeout / 1000)} seconds`)
  return new GithubError(`could not reach GitHub: ${errorMessage(error)}`)
}

async function send(url: string, timeout: number, headers: Record<string, string>) {
  const response = await fetch(url, {
    headers: { 'user-agent': 'sand', ...headers },
    signal: AbortSignal.timeout(timeout),
    redirect: 'follow',
  })
  if (limited(response)) throw limitError(response.headers)
  return response
}

async function githubGet<T>(
  url: string,
  timeout: number,
  read: (response: Response) => Promise<T>,
  headers: Record<string, string> = {},
): Promise<T | undefined> {
  try {
    const response = await send(url, timeout, headers)
    if (response.status === 404) return undefined
    if (!response.ok) throw statusError(response.status, url)
    return await read(response)
  } catch (error) {
    throw failure(error, timeout)
  }
}

class EtagCache<T> {
  private readonly entries = new Map<string, CacheEntry<T>>()

  async get(
    url: string,
    timeout: number,
    read: (response: Response) => Promise<T>,
    headers: Record<string, string> = {},
  ): Promise<CachedResponse<T>> {
    const cached = this.entries.get(url)
    const requestHeaders = cached ? { ...headers, 'if-none-match': cached.etag } : headers
    try {
      const response = await send(url, timeout, requestHeaders)
      if (response.status === 304 && cached) return { status: 'not-modified', value: cached.value }
      if (response.status === 404) {
        this.entries.delete(url)
        return { status: 'not-found' }
      }
      if (!response.ok) throw statusError(response.status, url)
      const value = await read(response)
      const etag = response.headers.get('etag')
      if (etag) this.entries.set(url, { etag, value })
      else this.entries.delete(url)
      return { status: 'fresh', value }
    } catch (error) {
      throw failure(error, timeout)
    }
  }
}

export { EtagCache, GithubError, githubGet, type CachedResponse }
