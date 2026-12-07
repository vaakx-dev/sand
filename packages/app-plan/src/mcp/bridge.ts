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

const RELAY = join(import.meta.dir, 'relay.ts')
const LOOPBACK = '127.0.0.1'
const LISTING = 'tools/list'

const mcpBridge = (tools: McpTools): Bridge => {
  const serve = mcpServer(tools)
  const token = crypto.randomUUID()
  const authorized = `Bearer ${token}`
  const lost = Promise.withResolvers<void>()
  let checkedIn = false
  let listed = false
  let closed = false

  const hangUp = () => {
    checkedIn = false
    if (!closed) lost.resolve()
  }

  const checkIn = () => {
    checkedIn = true
    return new Response(new ReadableStream({ cancel: hangUp }))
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
      void http.stop(true)
    },
  }
}

export { mcpBridge, type Bridge }
