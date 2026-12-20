import { connectBrowser } from '@sand/cdp'
import { expect, test } from 'bun:test'
import { WarmBrowser } from '../src/browser/warm'
import { createFetch } from '../src/fetch/download'

const url = 'https://example.org/'
const signal = new AbortController().signal
const fallback = async () => ({ url, type: 'text/plain', status: 200, body: 'From Chrome' })

function endpoint(mode: 'ok' | 'timeout' | 'crash') {
  return Bun.serve({
    hostname: '127.0.0.1', port: 0,
    fetch: (request, server) => server.upgrade(request) ? undefined : new Response('Bad request', { status: 400 }),
    websocket: {
      message(socket, message) {
        const { id, method, params, sessionId } = JSON.parse(String(message))
        if (method === 'Page.navigate') {
          if (mode === 'crash') return socket.close()
          if (mode === 'timeout') return
          const response = { url, status: 200, mimeType: 'text/html' }
          socket.send(JSON.stringify({ method: 'Network.responseReceived', sessionId, params: { type: 'Document', requestId: '1', response } }))
        }
        const value = params.expression?.includes('outerHTML') ? '<html><body>From Obscura</body></html>' : 'text'
        socket.send(JSON.stringify({ id, result: { sessionId: 'session', targetId: 'tab', result: { value } } }))
      },
    },
  })
}

test('an unavailable browser falls through immediately', async () => {
  const warm = new WarmBrowser(async () => undefined, console.error)
  try {
    expect((await createFetch([warm.visit, fallback])(url, signal)).text).toBe('From Chrome')
  } finally {
    await warm.close()
  }
})

test.each(['crash', 'timeout'] as const)('a browser %s switches tiers and the next page starts cleanly', async mode => {
  const broken = endpoint(mode)
  const working = endpoint('ok')
  let next = broken
  const warm = new WarmBrowser(async () => {
    const browser = await connectBrowser(`ws://127.0.0.1:${next.port}`)
    return { browser, close: browser.close }
  }, console.error, 60_000, 800)
  const load = createFetch([warm.visit, fallback])
  try {
    expect((await load(url, signal)).text).toBe('From Chrome')
    next = working
    expect((await load(`${url}next`, signal)).text).toBe('From Obscura')
  } finally {
    await warm.close()
    await Promise.all([broken.stop(true), working.stop(true)])
  }
})

test('idle cleanup and plugin shutdown reap the warm process', async () => {
  const server = endpoint('ok')
  const children: Bun.Subprocess[] = []
  const warm = new WarmBrowser(async () => {
    const browser = await connectBrowser(`ws://127.0.0.1:${server.port}`)
    const child = Bun.spawn([process.execPath, '-e', 'setInterval(() => {}, 1000)'])
    children.push(child)
    return { browser, async close() {
      child.kill()
      await Promise.all([child.exited, browser.close()])
    } }
  }, console.error, 50)
  try {
    await warm.visit(url, signal)
    await children[0]!.exited
    await warm.visit(url, signal)
    await warm.close()
    expect(children).toHaveLength(2)
    expect(children.every(child => child.exitCode !== null || child.signalCode !== null)).toBeTrue()
  } finally {
    for (const child of children) child.kill()
    await warm.close()
    await server.stop(true)
  }
})
