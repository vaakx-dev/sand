import { connectionLog } from '@sand/host-hub/contract'
import { isRecord } from '@sand/util'
import { errorCode, writePrivateAtomic } from '@sand/util/fs'
import { createHash } from 'node:crypto'
import { lstat, readFile, rm } from 'node:fs/promises'
import { connect, createServer, type Socket } from 'node:net'
import { join } from 'node:path'
import type { HostMessage, RuntimeActivity, RuntimeMessage } from './contract'

export interface PipePlace {
  path: string
  tokenFile: string
}

export interface ReattachInfo {
  id: string
  pid: number
  url: string
  secret: string
  activity: RuntimeActivity
}

export type HandshakeMessage =
  | { type: 'hello'; token: string; id: string; pid: number }
  | ({ type: 'reattach'; token: string } & ReattachInfo)

export type PipeHostMessage = HostMessage | { type: 'welcome' }

export type PipeRuntimeMessage = RuntimeMessage | HandshakeMessage

const homeKey = (home: string) => createHash('sha256').update(home).digest('hex').slice(0, 16)

export const placeOf = (home: string): PipePlace => ({
  path: process.platform === 'win32' ? `\\\\.\\pipe\\sand-host-${homeKey(home)}` : join(home, 'host.sock'),
  tokenFile: join(home, 'host.token'),
})

const parseLine = (line: string): Record<string, unknown> | undefined => {
  if (!line) return undefined
  try {
    const value: unknown = JSON.parse(line)
    return isRecord(value) && typeof value.type === 'string' ? value : undefined
  } catch {
    return undefined
  }
}

const isStringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string')

const parseHandshake = (raw: Record<string, unknown>): HandshakeMessage | undefined => {
  if (typeof raw.token !== 'string' || typeof raw.id !== 'string' || typeof raw.pid !== 'number') return undefined
  if (raw.type === 'hello') return { type: 'hello', token: raw.token, id: raw.id, pid: raw.pid }
  if (
    raw.type === 'reattach' &&
    typeof raw.url === 'string' &&
    typeof raw.secret === 'string' &&
    isRecord(raw.activity) &&
    isStringArray(raw.activity.sessions)
  ) {
    return {
      type: 'reattach',
      token: raw.token,
      id: raw.id,
      pid: raw.pid,
      url: raw.url,
      secret: raw.secret,
      activity: { sessions: raw.activity.sessions },
    }
  }
  return undefined
}

const readLines = (socket: Socket, take: (message: Record<string, unknown> | undefined) => void) => {
  let partial = ''
  socket.setEncoding('utf8')
  socket.on('data', (chunk: string) => {
    const lines = (partial + chunk).split('\n')
    partial = lines.pop() ?? ''
    for (const line of lines) take(parseLine(line))
  })
}

const peers = new WeakMap<Socket, string>()
const closing = new WeakSet<Socket>()

function pipeError(event: string, socket: Socket | undefined, error?: unknown) {
  const code = isRecord(error) && typeof error.code === 'string' && /^E[A-Z_]{2,30}$/.test(error.code) ? error.code : undefined
  const expectedReset = socket && closing.has(socket) && (code === 'ECONNRESET' || code === 'EPIPE')
  connectionLog(expectedReset ? 'pipe.shutdown.reset' : event, { runtime: socket && peers.get(socket), pid: process.pid, code })
}

function observe(socket: Socket) {
  socket.on('error', error => pipeError('pipe.socket.error', socket, error))
}

export const sendPipe = (socket: Socket | undefined, message: PipeHostMessage | PipeRuntimeMessage) => {
  if (!socket || socket.destroyed || !socket.writable) {
    pipeError('pipe.write.unavailable', socket)
    return false
  }
  if (message.type === 'stop' || message.type === 'drained') closing.add(socket)
  try {
    socket.write(`${JSON.stringify(message)}\n`, error => {
      if (error) pipeError('pipe.write.error', socket, error)
    })
    return true
  } catch (error) {
    pipeError('pipe.write.error', socket, error)
    return false
  }
}

export interface PipeServerHandlers {
  hello(id: string, pid: number, socket: Socket): boolean
  reattach(info: ReattachInfo, socket: Socket): void
  message(id: string, message: RuntimeMessage): void
  close(id: string, socket: Socket): void
}

async function clearStaleSocket(path: string) {
  const entry = await lstat(path).catch(error => {
    if (errorCode(error) !== 'ENOENT') throw error
  })
  if (!entry) return
  const occupied = Object.assign(new Error('Host socket already in use'), { code: 'EADDRINUSE' })
  if (!entry.isSocket()) throw occupied
  const failure = await new Promise<Error>((resolve, reject) => {
    const socket = connect(path, () => {
      socket.destroy()
      reject(occupied)
    })
    socket.once('error', resolve)
  })
  if (errorCode(failure) === 'ENOENT') return
  if (errorCode(failure) !== 'ECONNREFUSED') throw failure
  const current = await lstat(path)
  if (current.dev !== entry.dev || current.ino !== entry.ino) throw occupied
  await rm(path)
}

export const createPipeServer = (home: string, handlers: PipeServerHandlers) => {
  const place = placeOf(home)
  const token = crypto.randomUUID()
  const sockets = new Set<Socket>()
  let closed = false

  const server = createServer(socket => {
    if (closed) return void socket.destroy()
    sockets.add(socket)
    let runtimeId: string | undefined
    observe(socket)
    socket.on('close', () => {
      sockets.delete(socket)
      if (!closed && !runtimeId) pipeError('pipe.closed.beforeHandshake', socket)
      if (runtimeId) handlers.close(runtimeId, socket)
    })
    readLines(socket, raw => {
      if (!raw) return void socket.destroy()
      if (runtimeId && raw.type === 'drained') closing.add(socket)
      if (runtimeId) return handlers.message(runtimeId, raw as unknown as RuntimeMessage)
      const handshake = parseHandshake(raw)
      if (!handshake || handshake.token !== token) {
        pipeError('pipe.auth.rejected', socket)
        return void socket.destroy()
      }
      if (handshake.type === 'hello') {
        if (!handlers.hello(handshake.id, handshake.pid, socket)) return void socket.destroy()
      } else {
        handlers.reattach(handshake, socket)
      }
      runtimeId = handshake.id
      peers.set(socket, runtimeId)
      sendPipe(socket, { type: 'welcome' })
    })
  })

  const listen = async () => {
    if (process.platform !== 'win32') await clearStaleSocket(place.path)
    const listening = Promise.withResolvers<void>()
    server.once('error', listening.reject)
    server.listen(place.path, listening.resolve)
    await listening.promise
    server.off('error', listening.reject)
    server.on('error', error => pipeError('pipe.listen.error', undefined, error))
    await writePrivateAtomic(place.tokenFile, token)
  }

  const close = async () => {
    if (closed) return
    closed = true
    for (const socket of [...sockets]) socket.destroy()
    sockets.clear()
    if (!server.listening) return
    try {
      if (await tokenOf(place) === token) await rm(place.tokenFile, { force: true })
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()))
    }
  }

  return { listen, close, place }
}

export interface PipeClientHandlers {
  message(message: HostMessage): void
  close(): void
}

const tokenOf = (place: PipePlace) => readFile(place.tokenFile, 'utf8').catch(() => undefined)

export const connectPipe = async (
  home: string,
  handshake: (token: string) => HandshakeMessage,
  handlers: PipeClientHandlers,
): Promise<Socket | undefined> => {
  const place = placeOf(home)
  const token = await tokenOf(place)
  if (!token) return undefined
  return new Promise<Socket | undefined>(resolve => {
    let welcomed = false
    const socket = connect(place.path, () => {
      const hello = handshake(token)
      peers.set(socket, hello.id)
      if (!sendPipe(socket, hello)) socket.destroy()
    })
    const refused = () => {
      if (welcomed) return
      socket.destroy()
      resolve(undefined)
    }
    observe(socket)
    socket.once('error', refused)
    socket.once('close', refused)
    readLines(socket, raw => {
      if (!raw) return void socket.destroy()
      if (!welcomed) {
        if (raw.type !== 'welcome') return refused()
        welcomed = true
        socket.off('error', refused)
        socket.off('close', refused)
        socket.on('close', handlers.close)
        return resolve(socket)
      }
      if (raw.type === 'stop') closing.add(socket)
      handlers.message(raw as unknown as HostMessage)
    })
  })
}
