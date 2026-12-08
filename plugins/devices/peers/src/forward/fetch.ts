import { devicePaths, type ViaHead, viaChunk, type viaFetch, type RelayChunk } from '@sand/devices-contract'
import type { Caller, Hub, InputOf } from '@sand/host-hub/contract'
import { errorMessage } from '@sand/util'
import { bodylessStatuses, decodeBody, decodedReplyHeaders, encodeBytes } from '../encoding'

interface Body {
  owner: Caller
  controller: AbortController
}

const openPaths: string[] = [devicePaths.identity, devicePaths.ticket, devicePaths.pair, devicePaths.joinRequest]
const passedHeaders = new Set(['accept', 'accept-encoding', 'content-type', 'authorization'])
const ANSWER_TIMEOUT_MS = 30_000
const MAX_CHUNK_BYTES = 64 * 1024
const YIELD_EVERY_BYTES = 256 * 1024

const yieldTurn = () => new Promise<void>(resolve => setTimeout(resolve, 0))

const open = (pathname: string) => openPaths.includes(pathname) || pathname.startsWith(`${devicePaths.joinRequest}/`)

const requestHeaders = (headers: Record<string, string> = {}) =>
  Object.fromEntries(Object.entries(headers).filter(([name]) => passedHeaders.has(name.toLowerCase())))

const signedIn = (headers: Record<string, string>) => Object.keys(headers).some(name => name.toLowerCase() === 'authorization')

const targetUrl = (base: string, path: string, headers: Record<string, string>) => {
  const url = new URL(path, base)
  if (url.origin !== new URL(base).origin) throw new Error(`${url.pathname} can't be fetched through this PC`)
  if (!open(url.pathname) && !signedIn(headers)) throw new Error(`${url.pathname} needs a session on the PC it goes to`)
  return url
}

interface Asked {
  url: URL
  input: InputOf<typeof viaFetch>
  headers: Record<string, string>
  controller: AbortController
  timeoutMs: number
}

const timeoutOf = (timeout?: number) => Math.min(timeout ?? ANSWER_TIMEOUT_MS, ANSWER_TIMEOUT_MS)

const answer = async ({ url, input, headers, controller, timeoutMs }: Asked) => {
  const timer = setTimeout(() => controller.abort(new Error(`${url.host} didn't answer in time`)), timeoutMs)
  try {
    return await fetch(url, {
      method: input.method ?? 'GET',
      headers,
      body: decodeBody(input.body),
      redirect: 'manual',
      signal: controller.signal,
    })
  } finally {
    clearTimeout(timer)
  }
}

export const forwardFetches = (hub: Pick<Hub, 'tell'>) => {
  const bodies = new Map<string, Body>()

  const send = (owner: Caller, chunk: RelayChunk) => hub.tell(owner, viaChunk, chunk)

  const readChunk = async (reader: ReadableStreamDefaultReader<Uint8Array>, controller: AbortController, idleTimeoutMs: number) => {
    const timer = setTimeout(() => {
      controller.abort(new Error('stream went quiet'))
      void reader.cancel().catch(() => {})
    }, idleTimeoutMs)
    try {
      return await reader.read()
    } finally {
      clearTimeout(timer)
    }
  }

  const pump = async (stream: string, owner: Caller, body: ReadableStream<Uint8Array>, controller: AbortController, idleTimeoutMs: number) => {
    const reader = body.getReader()
    let sentSinceYield = 0
    try {
      for (;;) {
        const { done, value } = await readChunk(reader, controller, idleTimeoutMs)
        if (controller.signal.aborted) throw controller.signal.reason ?? new Error('stream aborted')
        if (done) return send(owner, { stream, done: true })
        for (let offset = 0; offset < value.byteLength; offset += MAX_CHUNK_BYTES) {
          if (!bodies.has(stream)) return void (await reader.cancel())
          const slice = offset === 0 && value.byteLength <= MAX_CHUNK_BYTES ? value : value.subarray(offset, offset + MAX_CHUNK_BYTES)
          send(owner, { stream, data: encodeBytes(slice) })
          sentSinceYield += slice.byteLength
          if (sentSinceYield >= YIELD_EVERY_BYTES) {
            sentSinceYield = 0
            await yieldTurn()
          }
        }
      }
    } catch (error) {
      if (bodies.has(stream)) send(owner, { stream, error: errorMessage(error) })
    } finally {
      bodies.delete(stream)
    }
  }

  const fetchHead = async (base: string, input: InputOf<typeof viaFetch>, owner: Caller): Promise<ViaHead> => {
    const headers = requestHeaders(input.headers)
    const url = targetUrl(base, input.path, headers)
    const controller = new AbortController()
    const timeoutMs = timeoutOf(input.timeout)
    const response = await answer({ url, input, headers, controller, timeoutMs })
    const head = { status: response.status, headers: decodedReplyHeaders(response.headers) }
    if (!response.body || bodylessStatuses.has(response.status)) return head
    const stream = crypto.randomUUID()
    bodies.set(stream, { owner, controller })
    void pump(stream, owner, response.body, controller, timeoutMs)
    return { ...head, stream }
  }

  const close = (stream: string, caller: Caller) => {
    const body = bodies.get(stream)
    if (body?.owner !== caller) return false
    bodies.delete(stream)
    body.controller.abort()
    return true
  }

  const leave = (caller: Caller) => {
    for (const [stream, body] of bodies) if (body.owner === caller) close(stream, caller)
  }

  const closeAll = () => {
    for (const body of bodies.values()) body.controller.abort()
    bodies.clear()
  }

  return { fetchHead, close, leave, closeAll }
}
