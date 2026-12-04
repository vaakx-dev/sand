class AccountGone extends Error {
  override name = 'AccountGone'
}

class RequestRejected extends Error {
  override name = 'RequestRejected'
}

class StreamStalled extends Error {
  override name = 'StreamStalled'
}

class ThreadLost extends Error {
  override name = 'ThreadLost'
}

class UsageLimited extends Error {
  override name = 'UsageLimited'

  constructor(
    message: string,
    readonly resetsAt?: number,
  ) {
    super(message)
  }
}

class ProviderTrouble extends Error {
  override name = 'ProviderTrouble'

  constructor(
    message: string,
    readonly waitMs?: number,
    options?: ErrorOptions,
  ) {
    super(message, options)
  }
}

const RATE_LIMITED = 429
const SERVER_ERROR = 500
const BUSY_STATUSES = new Set([408, 409, RATE_LIMITED])

const DROPPED_CODES = [
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'EPIPE',
  'ETIMEDOUT',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'EAI_AGAIN',
  'ConnectionClosed',
  'ConnectionRefused',
  'FailedToOpenSocket',
]

const busyStatus = (status: number) => BUSY_STATUSES.has(status) || status >= SERVER_ERROR

export { AccountGone, busyStatus, DROPPED_CODES, ProviderTrouble, RATE_LIMITED, RequestRejected, StreamStalled, ThreadLost, UsageLimited }
