import { connect } from 'node:net'
import type { Demand } from './slots'
import { type Ticket, readReports, send } from './wire'

interface Foreground extends Demand {
  signal: AbortSignal
  onWait?: (message: string) => void
}

type RunForeground = <T>(request: Foreground, run: (signal: AbortSignal) => Promise<T>) => Promise<T>

async function foregroundLease<T>(place: Ticket, { signal, onWait, ...demand }: Foreground, run: (signal: AbortSignal) => Promise<T>) {
  signal.throwIfAborted()
  const token = await Bun.file(place.tokenFile).text()
  signal.throwIfAborted()
  const granted = Promise.withResolvers<void>()
  const lost = new AbortController()
  const socket = connect(place.path, () => send(socket, { type: 'acquire', id: place.id, token, ...demand }))
  socket.on('error', granted.reject)
  socket.on('close', () => {
    const error = new Error('Lost the command keeper')
    granted.reject(error)
    lost.abort(error)
  })
  readReports(socket, report => {
    if (report?.type === 'waiting') return onWait?.(report.message)
    if (report?.type === 'granted') return granted.resolve()
    socket.destroy()
  })
  const cancel = () => granted.reject(signal.reason)
  signal.addEventListener('abort', cancel, { once: true })
  try {
    await granted.promise
    const running = AbortSignal.any([signal, lost.signal])
    running.throwIfAborted()
    return await run(running)
  } finally {
    signal.removeEventListener('abort', cancel)
    socket.destroy()
  }
}

export { foregroundLease }
export type { RunForeground }
