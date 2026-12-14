import { expect, spyOn, test } from 'bun:test'
import { createListen } from '../src/listen'

test('disconnects identify the device without logging credentials or arbitrary close text', async () => {
  using logs = spyOn(console, 'error').mockImplementation(() => {})
  const closed = Promise.withResolvers<void>()
  const listen = createListen({
    respond(_request, peer) {
      peer.upgrade({ ok: true, caller: { device: 'private-device', kind: 'phone' }, session: 'private-session' })
      return undefined
    },
    sessions: { attach() {}, detach() {} },
    proofs: { attach() {} },
    hub: { open() {}, message() {}, close: () => closed.resolve() },
  })
  const server = listen('127.0.0.1', 0)
  try {
    const socket = new WebSocket(`ws://127.0.0.1:${server.port}/?ticket=private-ticket`)
    socket.onopen = () => socket.close(4001, 'private-close')
    await closed.promise
    const records = logs.mock.calls.map(([line]) => String(line))
    expect(records.join('')).not.toContain('private-')
    expect(JSON.parse(records.find(line => line.includes('gateway.socket.closed'))!)).toMatchObject({
      code: 4001, reason: 'redacted', device: expect.any(String), kind: 'phone', ageMs: expect.any(Number), idleMs: expect.any(Number),
    })
  } finally {
    await server.stop(true)
  }
})
