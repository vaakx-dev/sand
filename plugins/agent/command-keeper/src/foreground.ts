import { connect } from 'node:net'
import { type Ticket, readReports, send } from './wire'

interface Foreground {
  resource: string
  owner: string
  signal: AbortSignal
}

type RunForeground = <T>(request: Foreground, run: (signal: AbortSignal) => Promise<T>) => Promise<T>

async function foregroundLease<T>(place: Ticket, { signal, resource, owner }: Foreground, run: (signal: AbortSignal) => Promise<T>) {
  signal.throwIfAborted()
  const token = await Bun.file(place.tokenFile).text()
  signal.throwIfAborted()
  const granted = Promise.withResolvers<void>()
  const closed = Promise.withResolvers<void>()
  const lost = new AbortController()
  const socket = connect(place.path, () => send(socket, { type: 'acquire', id: place.id, token, resource, owner }))
  socket.on('error', granted.reject)
  socket.on('close', () => {
    closed.resolve()
    const error = new Error('Lost the command keeper')
    granted.reject(error)
    lost.abort(error)
  })
  readReports(socket, report => {
    if (report?.type === 'failed') return granted.reject(new Error(report.error))
    if (report?.type === 'granted') return granted.resolve()
    socket.destroy()
  })
  const cancel = () => granted.reject(signal.reason)
  signal.addEventListener('abort', cancel, { once: true })
  try {
    await granted.promise
    const running = AbortSignal.any([signal, lost.signal])
    running.throwIfAborted()
    try {
      return await run(running)
    } finally {
      if (!socket.destroyed) {
        send(socket, { type: 'release' })
        await closed.promise
      }
    }
  } finally {
    signal.removeEventListener('abort', cancel)
    socket.destroy()
  }
}

export { foregroundLease }
export type { RunForeground }
