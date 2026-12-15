import { errorMessage } from '@sand/util'
import { createEtagStore, formatResetClock, type GitHubRateLimiter, githubRateLimitResetAt, isGitHubRateLimited } from '@sand/util/github'

type CachedResponse<T> =
  | { status: 'fresh'; value: T }
  | { status: 'not-modified'; value: T }
  | { status: 'not-found' }

class GithubError extends Error {}

function limitErrorAt(until: number) {
  return new GithubError(`GitHub is limiting how often this network can ask it for updates; try again after ${formatResetClock(until)}`)
}

function limitError(headers: Headers) {
  const at = githubRateLimitResetAt(headers)
  const when = at ? `after ${formatResetClock(at)}` : 'later'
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

async function send(url: string, timeout: number, headers: Record<string, string>, limiter?: GitHubRateLimiter) {
  limiter?.check()
  const response = await fetch(url, {
    headers: { 'user-agent': 'sand', 'cache-control': 'no-cache', ...headers },
    signal: AbortSignal.timeout(timeout),
    redirect: 'follow',
  })
  if (limiter) limiter.note(response)
  else if (isGitHubRateLimited(response)) throw limitError(response.headers)
  return response
}

async function githubGet<T>(
  url: string,
  timeout: number,
  read: (response: Response) => Promise<T>,
  headers: Record<string, string> = {},
  limiter?: GitHubRateLimiter,
): Promise<T | undefined> {
  try {
    const response = await send(url, timeout, headers, limiter)
    if (response.status === 404) return undefined
    if (!response.ok) throw statusError(response.status, url)
    return await read(response)
  } catch (error) {
    throw failure(error, timeout)
  }
}

class EtagCache<T> {
  private readonly entries = createEtagStore<T>()

  constructor(private readonly limiter?: GitHubRateLimiter) {}

  async get(
    url: string,
    timeout: number,
    read: (response: Response) => Promise<T>,
    headers: Record<string, string> = {},
  ): Promise<CachedResponse<T>> {
    const cached = this.entries.get(url)
    const requestHeaders = cached ? { ...headers, 'if-none-match': cached.etag } : headers
    try {
      const response = await send(url, timeout, requestHeaders, this.limiter)
      if (response.status === 304 && cached) return { status: 'not-modified', value: cached.value }
      if (response.status === 404) {
        this.entries.delete(url)
        return { status: 'not-found' }
      }
      if (!response.ok) throw statusError(response.status, url)
      const value = await read(response)
      const etag = response.headers.get('etag')
      if (etag) this.entries.set(url, etag, value)
      else this.entries.delete(url)
      return { status: 'fresh', value }
    } catch (error) {
      throw failure(error, timeout)
    }
  }
}

export { EtagCache, GithubError, githubGet, limitErrorAt, type CachedResponse }
