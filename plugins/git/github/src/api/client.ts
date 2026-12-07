import { createEtagStore, createGitHubRateLimiter, formatResetClock } from '@sand/util/github'
import { apiHeaders, apiUrl } from './endpoint'
import { GitHubError, reachError, rejectedError, restError, unreadableError } from './errors'
import { createLimit } from './limit'

const timeoutMs = 30_000
const most = 4

export interface ClientDeps {
  token(): Promise<string>
  rejected(): void
}

export interface Rest {
  rest<T>(method: string, path: string, body?: unknown): Promise<T>
}

export interface Client extends Rest {
  text(path: string): Promise<string>
  stream(url: string, signal: AbortSignal): Promise<Response>
}

const readJson = async (response: Response): Promise<unknown> => {
  const text = await response.text()
  if (!text) return undefined
  try {
    return JSON.parse(text)
  } catch {
    throw unreadableError()
  }
}

const limitError = (until: number) => new GitHubError(`This PC has used up its GitHub rate limit until ${formatResetClock(until)}; try again then.`)

export const createClient = (deps: ClientDeps): Client => {
  const limit = createLimit(most)
  const rate = createGitHubRateLimiter(limitError)
  const etags = createEtagStore()
  let lastToken: string | undefined

  const tokenFor = async () => {
    const token = await deps.token()
    if (lastToken !== undefined && lastToken !== token) etags.clear()
    lastToken = token
    return token
  }

  const exchange = <T>(url: string, init: RequestInit, extra: Record<string, string>, read: (response: Response) => Promise<T>) =>
    limit(async () => {
      rate.check()
      const token = await tokenFor()
      try {
        const response = await fetch(url, { ...init, headers: { ...apiHeaders(token), ...extra }, signal: AbortSignal.timeout(timeoutMs) })
        rate.note(response)
        if (response.status === 401) {
          deps.rejected()
          throw rejectedError()
        }
        return await read(response)
      } catch (error) {
        throw reachError(error, timeoutMs)
      }
    })

  return {
    rest<T>(method: string, path: string, body?: unknown) {
      const verb = method.toUpperCase()
      const cached = verb === 'GET' ? etags.get(path) : undefined
      const extra: Record<string, string> = {
        ...(cached ? { 'if-none-match': cached.etag } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      }
      const init: RequestInit = { method: verb, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }
      return exchange(`${apiUrl}${path}`, init, extra, async response => {
        if (response.status === 304 && cached) return cached.value as T
        const data = await readJson(response)
        if (!response.ok) throw restError(response.status, data)
        const etag = verb === 'GET' ? response.headers.get('etag') : null
        if (etag) etags.set(path, etag, data)
        return data as T
      })
    },
    text(path) {
      return exchange(`${apiUrl}${path}`, { method: 'GET' }, {}, async response => {
        if (!response.ok) throw restError(response.status, undefined)
        return response.text()
      })
    },
    async stream(url, signal) {
      const token = await tokenFor()
      return fetch(url, { headers: { ...apiHeaders(token), accept: 'text/event-stream' }, signal })
    },
  }
}
