import { ContractError } from '@sand/util'

type CalendarFetch = (input: string | URL, init?: RequestInit) => Promise<Response>

interface CalendarJsonCallOptions {
  provider: string
  method?: string
  headers?: Record<string, string>
  body?: unknown
  etag?: string
  signal?: AbortSignal
}

interface ErrorBody {
  error?: {
    code?: string
    message?: string
  }
}

class ProviderHttpError extends ContractError {
  static override readonly brand = Symbol.for('sand.error.ProviderHttpError')

  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message)
  }
}

function conflictMessage(provider: string): string {
  return `The event changed in ${provider} since sand last synced it. Try again after the next sync.`
}

async function failureOf(provider: string, response: Response): Promise<ProviderHttpError> {
  if (response.status === 412) return new ProviderHttpError(412, conflictMessage(provider))
  const body = (await response.json().catch(() => undefined)) as ErrorBody | undefined
  const detail = body?.error?.message ?? response.statusText
  return new ProviderHttpError(response.status, `${provider} answered ${response.status}: ${detail}`, body?.error?.code)
}

function httpStatusOf(error: unknown): number | undefined {
  return error instanceof ProviderHttpError ? error.status : undefined
}

function httpCodeOf(error: unknown): string | undefined {
  return error instanceof ProviderHttpError ? error.code : undefined
}

async function calendarJsonCall<T>(
  fetch: CalendarFetch,
  url: string | URL,
  { provider, method = 'GET', headers, body, etag, signal }: CalendarJsonCallOptions,
): Promise<T> {
  const requestHeaders = {
    ...headers,
    ...(body !== undefined && { 'content-type': 'application/json' }),
    ...(etag && { 'if-match': etag }),
  }
  const response = await fetch(url, {
    method,
    headers: requestHeaders,
    signal,
    ...(body !== undefined && { body: JSON.stringify(body) }),
  })
  if (!response.ok) throw await failureOf(provider, response)
  if (response.status === 204) return undefined as T
  const text = await response.text()
  return (text ? JSON.parse(text) : undefined) as T
}

export { type CalendarFetch, calendarJsonCall, type CalendarJsonCallOptions, httpCodeOf, httpStatusOf, ProviderHttpError }
