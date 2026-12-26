import { expect, spyOn, test } from 'bun:test'
import { createOutbound, createTraffic, measureResponse, methodName } from '../src/contract'
import { eventFrame } from '../src/frames'

test('an idle socket accepts one snapshot larger than the background budget', () => {
  const delivered: string[] = []
  const out = createOutbound({
    send: raw => delivered.push(raw), close() {}, terminate() { throw new Error('unexpected disconnect') },
  }, createTraffic('test'))
  const raw = eventFrame('session.update', { $session: { id: 'chat', title: 'x'.repeat(300 * 1024) } })
  out.send(raw, 'session.update')
  expect(delivered).toEqual([raw])
  expect(out.snapshot()).toMatchObject({ depth: 0, dropped: 0 })
})

test('a stalled urgent lane terminates once instead of losing replies or continuing to grow', () => {
  let terminated = 0
  let writes = 0
  const out = createOutbound({
    send() { writes++; return -1 }, close() {}, terminate() { terminated++ },
  }, createTraffic('test'))
  for (let id = 0; id < 520; id++) out.send(JSON.stringify({ type: 'result', id }), 'session.open', id)
  out.drain()
  expect(terminated).toBe(1)
  expect(writes).toBe(1)
  expect(out.snapshot()).toMatchObject({ depth: 0, bytes: 0, peakDepth: 512 })
})

function slowPhone() {
  const delivered: string[] = []
  const traffic = createTraffic('test')
  let buffered = 0
  const out = createOutbound({
    getBufferedAmount: () => buffered,
    send(raw) {
      delivered.push(raw)
      buffered = Buffer.byteLength(raw)
      return -1
    },
    close() {},
    terminate() { throw new Error('unexpected disconnect') },
  }, traffic)
  const event = (name: string, payload: unknown) => out.send(eventFrame(name, payload), name)
  const drain = () => {
    buffered = 0
    out.drain()
    return JSON.parse(delivered.at(-1)!)
  }
  event('agent.change', { id: 'first' })
  return { out, event, delivered, drain }
}

test('a queued send is not retried; replies pass snapshots, and a removal follows the last state', () => {
  const { event, out, delivered, drain } = slowPhone()
  for (let i = 0; i < 100; i++) {
    event('agent.change', { id: 'a', i })
    event('agent.change', { id: 'b', i })
    event('session.head', [{ $session: { id: 'c' } }, { i }])
  }
  out.send('{"type":"result","id":7}', 'session.open', 7)
  event('agent.remove', 'b')
  expect(delivered).toHaveLength(1)
  expect(out.snapshot()).toMatchObject({ depth: 5, coalesced: 297 })
  expect(drain().id).toBe(7)
  expect(drain().payload).toEqual({ id: 'b', i: 99 })
  expect(drain().name).toBe('agent.remove')
  expect(drain().payload).toEqual({ id: 'a', i: 99 })
  expect(drain().payload[1].i).toBe(99)
  expect(out.snapshot().depth).toBe(0)
})

test('overflow sheds snapshots once per blocked interval and still accepts interactive work', () => {
  const { event, out, drain } = slowPhone()
  for (let i = 0; i < 2000; i++) event('agent.change', { id: String(i), text: 'x'.repeat(1024) })
  expect(out.snapshot().peakBytes).toBeLessThan(257 * 1024)
  expect(out.snapshot().dropped).toBeGreaterThan(1500)
  out.send('{"type":"result","id":8}', 'session.since', 8)
  expect(drain().name).toBe('hub.resync')
  expect(drain().id).toBe(8)
  expect(drain().name).toBe('agent.change')
})

test('wire counters distinguish native compression from known payload sizes and count chunked bodies without recording payloads or arbitrary methods', async () => {
  using logs = spyOn(console, 'error').mockImplementation(() => {})
  const traffic = createTraffic('test', 'private-device')
  const writes: boolean[] = []
  const out = createOutbound({
    send(raw, compress) {
      writes.push(!!compress)
      return Buffer.byteLength(raw)
    },
    close() {}, terminate() {},
  }, traffic, 'native')
  const raw = eventFrame('agent.change', { id: 'a', value: 'private-α'.repeat(200) })
  out.send(raw, 'agent.change')
  const small = eventFrame('session.head', ['α'])
  out.send(small, 'session.head')
  expect(writes).toEqual([true, false])
  const reply = measureResponse(traffic, 'GET', '/assets/*', new Response('private-α'))
  expect(await reply.text()).toBe('private-α')
  traffic.record('in ' + methodName('private-rpc'), 12)
  expect(traffic.snapshot()).toMatchObject({
    'GET /assets/*': { raw: 10 }, 'in unknown': { raw: 12 },
    'out agent.change': { raw: Buffer.byteLength(raw), encoded: 0, unknownEncoding: 1 },
    'out session.head': { raw: Buffer.byteLength(small), encoded: Buffer.byteLength(small), unknownEncoding: 0 },
  })
  out.close()
  expect(JSON.stringify(logs.mock.calls)).not.toContain('private-')
})

test('routing headers coalesce snapshots before a large barrier without parsing the frame body', () => {
  const { out, drain } = slowPhone()
  const frame = (name: string, entity: string, payload: unknown) => JSON.stringify({ type: 'event', name, entity, payload })
  const entry = frame('session.entry', 'a', 'x'.repeat(500_000))
  {
    using parse = spyOn(JSON, 'parse')
    out.send(frame('session.head', 'a', 1), 'session.head')
    out.send(frame('session.head', 'b', 2), 'session.head')
    out.send(frame('session.head', 'a', 3), 'session.head')
    out.send(entry, 'session.entry')
    expect(parse).not.toHaveBeenCalled()
  }
  expect(out.snapshot()).toMatchObject({ depth: 3, coalesced: 1 })
  expect(drain().payload).toBe(3)
  expect(drain().name).toBe('session.entry')
  expect(drain().payload).toBe(2)
  out.send(frame('session.update', 'b', 'x'.repeat(300_000)), 'session.update')
  expect(out.snapshot().dropped).toBe(1)
  expect(drain().name).toBe('hub.resync')
})
