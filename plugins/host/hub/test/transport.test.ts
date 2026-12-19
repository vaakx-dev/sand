import { expect, spyOn, test } from 'bun:test'
import { createOutbound, createTraffic, measureResponse, methodName } from '../src/contract'
import { eventFrame } from '../src/frames'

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

test('wire counters measure actual encoded data and chunked bodies without recording payloads or arbitrary methods', async () => {
  using logs = spyOn(console, 'error').mockImplementation(() => {})
  const traffic = createTraffic('test', 'private-device')
  let sent = 0
  const out = createOutbound({
    send: () => 0,
    sendBinary(data) { return sent = data.byteLength },
    close() {}, terminate() {},
  }, traffic, 'gzip')
  const raw = eventFrame('agent.change', { id: 'a', value: 'private-α'.repeat(200) })
  out.send(raw, 'agent.change')
  expect(sent).toBeGreaterThan(0)
  expect(sent).toBeLessThan(Buffer.byteLength(raw))
  const reply = measureResponse(traffic, 'GET', '/assets/*', new Response('private-α'))
  expect(await reply.text()).toBe('private-α')
  traffic.record('in ' + methodName('private-rpc'), 12)
  expect(traffic.snapshot()).toMatchObject({
    'GET /assets/*': { raw: 10 }, 'in unknown': { raw: 12 }, 'out agent.change': { raw: Buffer.byteLength(raw), encoded: sent },
  })
  out.close()
  expect(JSON.stringify(logs.mock.calls)).not.toContain('private-')
})
