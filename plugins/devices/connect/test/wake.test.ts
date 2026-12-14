import { connectionPing } from '@sand/devices-contract'
import { until } from '@sand/harness/until'
import { expect, test } from 'bun:test'
import { connectionEvents } from '../src/diagnostics'
import { wakeGrace } from '../src/timing'
import { aDevice, connected, connectTo, fakePc } from './pc'

const tailnet = 'https://desk.example.ts.net'

test('waking keeps a socket that still answers, and tells listeners once it does', async () => {
  const pc = fakePc()
  const { connection, wake, shown } = connectTo(pc)
  await until(() => connected(connection))

  wake()
  expect(connection.freshness().state).toBe('checking')
  await until(() => connection.freshness().state === 'live')

  expect(shown()).toBe('live')
  expect(pc.sockets).toHaveLength(1)
  expect(connected(connection)).toBe(true)
})

test('waking replaces a socket that went quiet within a moment, without backing off', async () => {
  const pc = fakePc()
  const { connection, wake } = connectTo(pc, [tailnet], false)
  await until(() => connected(connection))

  pc.sockets[0]!.silent = true
  const woke = Date.now()
  wake()

  await until(() => pc.sockets.length === 2 && connection.freshness().state === 'live')
  expect(Date.now() - woke).toBeLessThan(900)
  expect(connected(connection)).toBe(true)
})

test('waking while a dial hangs dials again at once instead of waiting it out', async () => {
  const pc = fakePc()
  const { connection, wake } = connectTo(pc, [tailnet], false)
  await until(() => connected(connection))

  pc.answers.set(tailnet, 'hang')
  pc.sockets[0]!.drop('the phone slept')
  await until(() => connection.status().phase === 'connecting')
  await Bun.sleep(wakeGrace + 1)
  pc.answers.set(tailnet, 'up')
  const woke = Date.now()
  wake()

  await until(() => connected(connection))
  expect(Date.now() - woke).toBeLessThan(300)
})

test('waking after failed tries starts over from the first attempt', async () => {
  const pc = fakePc()
  pc.answers.set(tailnet, 'down')
  const { connection, wake } = connectTo(pc, [tailnet], false)
  const failedTwice = () => {
    const status = connection.status()
    return status.phase === 'reconnecting' && status.attempt >= 2
  }
  await until(failedTwice)

  pc.answers.set(tailnet, 'up')
  wake()

  expect(connection.status()).toMatchObject({ phase: 'connecting', attempt: 1 })
  await until(() => connected(connection), { timeoutMs: 300 })
})

test('waking replaces a socket when ping returns a non-timeout error', async () => {
  const pc = fakePc()
  const { connection, wake } = connectTo(pc, [tailnet], false)
  await until(() => connected(connection))

  pc.sockets[0]!.failPing = true
  wake()

  await until(() => pc.sockets.length === 2 && connected(connection), { timeoutMs: 500 })
  expect(connection.freshness().state).toBe('live')
})

test('a synchronous send failure drops the broken socket and reconnects immediately', async () => {
  const pc = fakePc()
  const { connection, wake } = connectTo(pc, [tailnet], false)
  await until(() => connected(connection))

  pc.sockets[0]!.throwOnSend = true
  wake()

  await until(() => pc.sockets.length === 2 && connected(connection), { timeoutMs: 1000 })
  expect(connection.freshness().state).toBe('live')
})

test('network wake aborts a hung dial immediately without waiting for wakeGrace', async () => {
  const pc = fakePc()
  const { connection, wake } = connectTo(pc, [tailnet], false)
  await until(() => connected(connection))

  pc.answers.set(tailnet, 'hang')
  pc.sockets[0]!.drop('network switched')
  await until(() => connection.status().phase === 'connecting')
  pc.answers.set(tailnet, 'up')
  const woke = Date.now()
  wake('network')

  await until(() => connected(connection))
  expect(Date.now() - woke).toBeLessThan(300)
})

test('reporting offline does not trap the connection when a route is actually reachable', async () => {
  const pc = fakePc()
  const { connection } = connectTo(pc, [tailnet], false, undefined, () => false)

  await until(() => connected(connection), { timeoutMs: 500 })
  expect(connected(connection)).toBe(true)
})

test('reporting offline when unreachable enters offline phase and recovers on network wake', async () => {
  const pc = fakePc()
  pc.answers.set(tailnet, 'down')
  const { connection, wake } = connectTo(pc, [tailnet], false, undefined, () => false)

  await until(() => connection.status().phase === 'offline', { timeoutMs: 500 })
  pc.answers.set(tailnet, 'up')
  wake('network')

  await until(() => connected(connection), { timeoutMs: 500 })
  expect(connected(connection)).toBe(true)
})

test('network changes race alternative routes and reject requests stranded on the silent socket', async () => {
  const wifi = 'http://192.168.1.9:4999'
  const pc = fakePc()
  pc.answers.set(tailnet, 'down')
  const { connection, wake } = connectTo(pc, [wifi, tailnet], false)
  await until(() => connected(connection))
  pc.sockets[0]!.silent = true
  const stranded = connection.call(connectionPing, {}).then(() => false, () => true)
  pc.answers.set(wifi, 'hang')
  pc.answers.set(tailnet, 'hang')
  wake('network')
  await Bun.sleep(wakeGrace + 100)
  pc.answers.set(tailnet, 'up')
  wake('network')
  await until(() => connection.freshness().state === 'live', { timeoutMs: 1000 })
  expect(connection.status()).toMatchObject({ phase: 'connected', route: { url: tailnet } })
  expect(await Promise.race([stranded, Bun.sleep(100).then(() => false)])).toBe(true)
})

test('wake stops using an unresponsive socket even when every replacement hangs', async () => {
  const pc = fakePc()
  const { connection, wake } = connectTo(pc, [tailnet], false)
  await until(() => connected(connection))
  pc.sockets[0]!.silent = true
  pc.answers.set(tailnet, 'hang')
  wake('pageshow')
  await until(() => connection.freshness().state === 'stale', { timeoutMs: 3100 })
  pc.answers.set(tailnet, 'up')
  wake('network')
  await until(() => connected(connection), { timeoutMs: 500 })
})

test('a signer that never settles cannot hold the dial lock forever', async () => {
  const pc = fakePc()
  const device = aDevice()
  const sign = device.signer.sign.bind(device.signer)
  let first = true
  device.signer.sign = input => {
    if (!first) return sign(input)
    first = false
    return new Promise(() => {})
  }
  const { connection } = connectTo(pc, [tailnet], false, device)
  await until(() => connected(connection), { timeoutMs: 11500 })
  expect(pc.probed).toHaveLength(2)
}, 13000)

test('reconnect history is bounded and omits addresses, arbitrary triggers and close reasons', async () => {
  const pc = fakePc()
  const { connection, wake } = connectTo(pc, [tailnet], false)
  await until(() => connected(connection))
  for (let i = 0; i < 150; i++) wake('secret-trigger')
  pc.sockets[0]!.drop('secret-close')
  wake('network')
  await until(() => connected(connection))
  const events = connectionEvents()
  expect(events).toHaveLength(128)
  expect(events.every(event => Number.isFinite(event.at))).toBe(true)
  expect(events.some(event => event.event === 'connected' && event.route === 'tailscale')).toBe(true)
  expect(JSON.stringify(events)).not.toMatch(/secret|desk.example|nonce|signature|ticket/)
})
