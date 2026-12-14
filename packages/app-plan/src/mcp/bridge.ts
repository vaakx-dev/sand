import { join } from 'node:path'
import { fieldsOf } from '../json'
import { mcpServer, SERVER_NAME, type McpTools } from './server'

interface StdioServer {
  name: string
  command: string
  args: string[]
  env: Array<{ name: string; value: string }>
}

interface Bridge {
  server: StdioServer
  attached(): boolean
  lost: Promise<void>
  close(): void
}

interface BridgeOptions {
  heartbeatMs?: number
}

const RELAY = join(import.meta.dir, 'relay.ts')
const LOOPBACK = '127.0.0.1'
const LISTING = 'tools/list'
const DEFAULT_HEARTBEAT_MS = 30_000
const HEARTBEAT = new TextEncoder().encode('\n')

const mcpBridge = (tools: McpTools, { heartbeatMs = DEFAULT_HEARTBEAT_MS }: BridgeOptions = {}): Bridge => {
  const serve = mcpServer(tools)
  const token = crypto.randomUUID()
  const authorized = `Bearer ${token}`
  const lost = Promise.withResolvers<void>()
  const streams = new Set<() => void>()
  let checkedIn = false
  let listed = false
  let closed = false

  const hangUp = () => {
    checkedIn = false
    if (!closed) lost.resolve()
  }

  const checkIn = () => {
    checkedIn = true
    let timer: ReturnType<typeof setInterval> | undefined
    let stop = () => {}
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const beat = () => {
          try {
            controller.enqueue(HEARTBEAT)
          } catch {
            stop()
          }
        }
        stop = () => {
          clearInterval(timer)
          timer = undefined
          streams.delete(stop)
          try {
            controller.close()
          } catch {}
        }
        streams.add(stop)
        beat()
        if (heartbeatMs > 0) {
          timer = setInterval(beat, heartbeatMs)
          timer.unref?.()
        }
      },
      cancel() {
        stop()
        hangUp()
      },
    })
    return new Response(stream, {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-cache',
      },
    })
  }

  const answer = async (request: Request) => {
    const message = fieldsOf(await request.json().catch(() => undefined))
    const reply = await serve(message)
    if (message.method === LISTING) listed = true
    return reply ? Response.json(reply) : new Response(null, { status: 204 })
  }

  const http = Bun.serve({
    hostname: LOOPBACK,
    port: 0,
    idleTimeout: 0,
    fetch(request) {
      if (request.headers.get('authorization') !== authorized) return new Response('Unauthorized', { status: 401 })
      return request.method === 'GET' ? checkIn() : answer(request)
    },
  })

  return {
    server: {
      name: tools.name ?? SERVER_NAME,
      command: process.execPath,
      args: [RELAY],
      env: [
        { name: 'SAND_MCP_URL', value: `http://${LOOPBACK}:${http.port}` },
        { name: 'SAND_MCP_TOKEN', value: token },
      ],
    },
    attached: () => listed && checkedIn,
    lost: lost.promise,
    close() {
      closed = true
      for (const stop of [...streams]) stop()
      void http.stop(true)
    },
  }
}

export { mcpBridge, type Bridge, type BridgeOptions }
