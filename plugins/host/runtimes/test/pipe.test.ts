import { expect, spyOn, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connectPipe, createPipeServer, sendPipe } from '../src/pipe'

test('pipe diagnostics keep failure codes but omit tokens, error text and payloads', async () => {
  using logs = spyOn(console, 'error').mockImplementation(() => {})
  const home = await mkdtemp(join(tmpdir(), 'sand-pipe-'))
  const closed = Promise.withResolvers<void>()
  const server = createPipeServer(home, {
    hello: () => true, reattach() {}, message() {}, close: () => closed.resolve(),
  })
  try {
    await server.listen()
    const denied = await connectPipe(home, () => ({ type: 'hello', token: 'private-token', id: 'private-id', pid: process.pid }), { message() {}, close() {} })
    expect(denied).toBeUndefined()
    const socket = await connectPipe(home, token => ({ type: 'hello', token, id: 'test-runtime', pid: process.pid }), { message() {}, close() {} })
    if (!socket) throw new Error('handshake failed')
    socket.destroy(Object.assign(new Error('private-error'), { code: 'ECONNRESET' }))
    await closed.promise
    expect(sendPipe(socket, { type: 'event', name: 'test', payload: 'private-data' })).toBe(false)
    const records = logs.mock.calls.map(([line]) => String(line))
    expect(records.join('')).not.toContain('private-')
    expect(records.join('')).toContain('pipe.closed.beforeHandshake')
    expect(records.join('')).not.toContain(await Bun.file(server.place.tokenFile).text())
    expect(JSON.parse(records.find(line => line.includes('pipe.socket.error'))!)).toMatchObject({ runtime: 'test-runtime', code: 'ECONNRESET' })
    expect(JSON.parse(records.find(line => line.includes('pipe.write.unavailable'))!)).toMatchObject({ runtime: 'test-runtime' })
  } finally {
    await server.close()
    await rm(home, { recursive: true, force: true })
  }
})
