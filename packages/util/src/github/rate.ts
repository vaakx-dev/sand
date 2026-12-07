interface GitHubRateLimiter {
  check(): void
  note(response: Response): void
}

const DEFAULT_FALLBACK_MS = 60_000

const GITHUB_API_HEADERS: Readonly<Record<string, string>> = {
  accept: 'application/vnd.github+json',
  'x-github-api-version': '2022-11-28',
  'user-agent': 'sand',
}

function githubRateLimitResetAt(headers: Headers): number | undefined {
  const after = Number(headers.get('retry-after'))
  if (after > 0) return Date.now() + after * 1000
  const reset = Number(headers.get('x-ratelimit-reset'))
  if (reset > 0) return reset * 1000
  return undefined
}

function isGitHubRateExhausted(response: Response): boolean {
  return response.headers.get('x-ratelimit-remaining') === '0'
}

function isGitHubRateLimited(response: Response): boolean {
  return response.status === 429 || (response.status === 403 && (isGitHubRateExhausted(response) || response.headers.has('retry-after')))
}

function formatResetClock(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function createGitHubRateLimiter(onLimited: (until: number) => Error): GitHubRateLimiter {
  let blockedUntil: number | undefined

  function resetTarget(headers: Headers): number {
    return githubRateLimitResetAt(headers) ?? Date.now() + DEFAULT_FALLBACK_MS
  }

  return {
    check(): void {
      if (blockedUntil === undefined) return
      if (blockedUntil > Date.now()) throw onLimited(blockedUntil)
      blockedUntil = undefined
    },
    note(response: Response): void {
      if (isGitHubRateLimited(response)) {
        blockedUntil = resetTarget(response.headers)
        throw onLimited(blockedUntil)
      }
      if (response.ok && isGitHubRateExhausted(response)) blockedUntil = resetTarget(response.headers)
    },
  }
}

export {
  createGitHubRateLimiter,
  formatResetClock,
  GITHUB_API_HEADERS,
  type GitHubRateLimiter,
  githubRateLimitResetAt,
  isGitHubRateExhausted,
  isGitHubRateLimited,
}
