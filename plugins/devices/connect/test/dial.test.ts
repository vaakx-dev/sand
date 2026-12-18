import { until } from '@sand/harness/until'
import { afterEach, expect, jest, test } from 'bun:test'
import { restartRetry } from '../src/timing'
import { connected, connectTo, fakePc } from './pc'

const loopback = 'http://127.0.0.1:4999'
const wifi = 'http://192.168.0.2:4317'
afterEach(() => jest.useRealTimers())

const tailnet = 'https://desk.example.ts.net'

test("a device that isn't the PC never dials the PC's loopback address", async () => {
  const pc = fakePc()
  const { connection } = connectTo(pc, [loopback, wifi], false)
  await until(() => connected(connection))

  expect(pc.probed).not.toContain(loopback)
  expect(connection.diagnosis().routes.map(entry => entry.route.key)).toEqual([wifi])
})

test('the first route that answers is used without waiting on a better one', async () => {
  const pc = fakePc()
  pc.answers.set(wifi, 'hang')
  jest.useFakeTimers()
  const { connection, when } = connectTo(pc, [wifi, tailnet], false)

  await when(() => connected(connection))
  const status = connection.status()
  expect(status.phase === 'connected' && status.route.key).toBe(tailnet)
})

test('a restart gets a quick first try, then doubles the delay between retries', async () => {
  const pc = fakePc()
  jest.useFakeTimers()
  const { connection, when } = connectTo(pc, [wifi], false)
  await when(() => connected(connection))

  pc.answers.set(wifi, 'down')
  pc.sockets[0]!.drop('server restarting')
  const retrying = (attempt: number) => {
    const status = connection.status()
    return status.phase === 'reconnecting' && status.attempt === attempt
  }
  await when(() => retrying(1))
  jest.advanceTimersByTime(restartRetry)
  await when(() => retrying(2))
  pc.answers.set(wifi, 'up')
  jest.advanceTimersByTime(restartRetry * 2 - 1)
  expect(retrying(2)).toBe(true)
  jest.advanceTimersByTime(1)
  await when(() => connected(connection))
  expect(pc.probed).toHaveLength(3)
})

test('a route whose hello hangs does not block a second route from connecting', async () => {
  const pc = fakePc()
  pc.answers.set(wifi, 'hang-hello')
  jest.useFakeTimers()
  const { connection, when } = connectTo(pc, [wifi, tailnet], false)

  await when(() => connected(connection))
  const status = connection.status()
  expect(status.phase === 'connected' && status.route.key).toBe(tailnet)
})
