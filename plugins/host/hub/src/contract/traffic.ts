import { deviceHint } from './diagnostics'

const methods = new Set(['hello', 'ui.focus', 'ui.watch', 'session.open', 'session.since', 'thread.send', 'agent.send'])
export function declareMethod(id: string) {
  methods.add(id)
  return id
}

export const methodName = (id: string) => methods.has(id) ? id : 'unknown'

interface Count {
  frames: number
  raw: number
  encoded: number
  unknownEncoding: number
}

const aggregates = new Map<string, Traffic>()

export function createTraffic(layer: string, device?: string) {
  const counts = new Map<string, Count>()
  let timer: Timer | undefined
  const client = device && deviceHint(device)
  let aggregate: Traffic | undefined
  if (device) {
    aggregate = aggregates.get(layer) ?? createTraffic(layer)
    aggregates.set(layer, aggregate)
  }
  let queue: (() => object) | undefined

  const snapshot = () => Object.fromEntries([...counts].map(([name, count]) => [name, { ...count }]))
  const flush = () => {
    clearTimeout(timer)
    timer = undefined
    if (!counts.size) return
    console.error(JSON.stringify({ time: new Date().toISOString(), event: 'wire.summary', layer, client, traffic: snapshot(), queue: queue?.() }))
    counts.clear()
  }
  const record = (name: string, raw: number, encoded: number | null = raw) => {
    aggregate?.record(name, raw, encoded)
    const key = counts.size >= 512 && !counts.has(name) ? 'other' : name
    const entry = counts.get(key) ?? { frames: 0, raw: 0, encoded: 0, unknownEncoding: 0 }
    entry.frames++
    entry.raw += raw
    if (encoded === null) entry.unknownEncoding++
    else entry.encoded += encoded
    counts.set(key, entry)
    timer ??= setTimeout(flush, 30_000).unref()
  }
  return { record, snapshot, flush, observe: (read: () => object) => { queue = read } }
}

export type Traffic = ReturnType<typeof createTraffic>

const httpMethods = new Set(['HEAD', 'GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'])

export function measureResponse(traffic: Traffic, method: string, template: string, response: Response): Response {
  const name = (httpMethods.has(method) ? method : 'OTHER') + ' ' + template
  const length = response.headers.get('content-length')
  if (!response.body || method === 'HEAD' || (length !== null && /^\d+$/.test(length))) {
    traffic.record(name, !response.body || method === 'HEAD' ? 0 : Number(length))
    return response
  }
  let bytes = 0
  const body = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      bytes += chunk.byteLength
      controller.enqueue(chunk)
    },
    flush() { traffic.record(name, bytes) },
  }))
  return new Response(body, { headers: response.headers, status: response.status, statusText: response.statusText })
}
