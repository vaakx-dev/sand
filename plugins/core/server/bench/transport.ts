import { turnChangeWire } from '@sand/engine/contract'
import { createOutbound, createTraffic, measureResponse } from '@sand/host-hub/contract'
import { broadcastToWatchers } from '../src/socket/forward'
import { eventFrame, type Socket } from '../src/socket/sockets'

const decoder = new TextDecoder()
const marker = 'unrelated-content'
const bandwidth = 256 * 1024 / 1000
const response = 'idle'.repeat(180)
const handset = {} as Socket

async function measure(priority: boolean) {
  const times: number[] = []
  let rawBytes = 0
  let encodedBytes = 0
  let httpBytes = 0
  let peakDepth = 0
  let peakBytes = 0
  let leaked = 0
  let coalesced = 0
  const traffic = createTraffic(priority ? 'priority' : 'fifo')
  for (let generation = 0; generation <= 5; generation++) {
    let now = 0
    let finish = 0
    const queue: { end: number; start?: number; bytes: number }[] = []
    const starts = new Map<number, number>()
    let buffered = 0
    function send(raw: string, size: number) {
      rawBytes += Buffer.byteLength(raw)
      encodedBytes += size
      if (raw.includes(marker)) leaked++
      const message = JSON.parse(raw)
      finish = Math.max(now, finish) + size / bandwidth
      queue.push({ end: finish, start: starts.get(message.id), bytes: size })
      buffered += size
      return -1
    }
    const out = priority ? createOutbound({
      send: raw => send(raw, Buffer.byteLength(raw)),
      sendBinary: bytes => send(decoder.decode(Bun.gunzipSync(bytes.slice())), bytes.byteLength),
      getBufferedAmount: () => buffered,
      close() {}, terminate() { throw new Error('disconnected') },
    }, traffic, 'gzip') : undefined
    function enqueue(raw: string, name: string, id?: number) {
      if (out) out.send(raw, name, id)
      else {
        const size = Buffer.byteLength(raw)
        send(raw, size >= 256 ? Math.min(size, Bun.gzipSync(raw, { level: 1 }).byteLength) : size)
      }
      const stats = out?.snapshot()
      peakDepth = Math.max(peakDepth, (stats?.depth ?? 0) + queue.length)
      peakBytes = Math.max(peakBytes, (stats?.bytes ?? 0) + buffered)
    }
    function advance(until: number) {
      while (queue.length && queue[0]!.end <= until) {
        const frame = queue.shift()!
        now = frame.end
        buffered -= frame.bytes
        if (frame.start !== undefined) times.push(now - frame.start)
        out?.drain()
      }
      now = until
    }
    const broadcast = broadcastToWatchers((event, payload, to) => {
      if (!to || to(handset)) enqueue(eventFrame(event.id, payload), event.id)
    }, (_, id) => id === 'idle')
    const asset = measureResponse(traffic, 'GET', '/assets/*', new Response('a'.repeat(4096)))
    httpBytes += (await asset.arrayBuffer()).byteLength
    enqueue(JSON.stringify({ type: 'result', id: 0, result: { fresh: { sync: generation } } }), 'hello', 0)
    for (let tick = 1; tick <= 40; tick++) {
      advance(tick * 10)
      for (let n = 0; n < 20; n++) {
        const id = 'worker-' + n
        const ref = { $session: { id } }
        enqueue(eventFrame('agent.change', { id, tick, summary: 's'.repeat(800) }), 'agent.change')
        enqueue(eventFrame('session.head', [ref, { id: tick }]), 'session.head')
        broadcast(turnChangeWire, [ref, { session: id, id, step: tick, prompt: marker }])
      }
      starts.set(tick, now)
      enqueue(JSON.stringify({ type: 'result', id: tick, result: response }), 'session.open', tick)
    }
    advance(Infinity)
    const stats = out?.snapshot()
    coalesced += stats?.coalesced ?? 0
    if (stats?.depth) throw new Error('undrained backlog')
  }
  if (times.length !== 240 || leaked) throw new Error('lost replies or unrelated content')
  times.sort((a, b) => a - b)
  const percentile = (p: number) => Number(times[Math.ceil(times.length * p) - 1]!.toFixed(3))
  return { p50: percentile(.5), p95: percentile(.95), max: percentile(1), rawBytes, encodedBytes, httpBytes, peakDepth, peakBytes, coalesced, leaked }
}

console.log({ fifo: await measure(false), priority: await measure(true) })
