import { expect, test } from 'bun:test'
import type { Bundle } from '../src/bundle/build'
import { createEncodedCache } from '../src/bundle/compress'
import { workerResponse } from '../src/pwa/worker'

type Answer = (request: Request) => Promise<Response>

interface FetchEvent {
  request: Request
  respondWith(response: Promise<Response>): void
  waitUntil(work: Promise<unknown>): void
}

interface LifecycleEvent {
  waitUntil(work: Promise<unknown>): void
}

const ORIGIN = 'https://sand.localhost'

const cacheStorage = (entries = new Map<string, Response>()) => {
  const added: string[][] = []
  const pathOf = (key: Request | string) => new URL(typeof key === 'string' ? key : key.url, ORIGIN).pathname
  const cache = {
    keys: async () => [...entries.keys()].map(path => new Request(ORIGIN + path)),
    match: async (key: Request | string) => entries.get(pathOf(key))?.clone(),
    put: async (key: Request | string, response: Response) => void entries.set(pathOf(key), response),
    addAll: async (paths: string[]) => {
      added.push([...paths])
      for (const path of paths) entries.set(pathOf(path), new Response(path))
    },
    delete: async (key: Request | string) => entries.delete(pathOf(key)),
  }
  return {
    entries,
    added,
    storage: { open: async () => cache, keys: async () => ['sand-shell-v2'], delete: async () => true },
  }
}

const emptyBundle: Bundle = { entry: '', preload: [], assets: new Map(), bundled: [], problems: [], failed: {} }

const startWorker = async (answer: { current: Answer }, bundle: Bundle = emptyBundle, entries = new Map<string, Response>()) => {
  const listeners = new Map<string, (event: unknown) => void>()
  const self = {
    addEventListener: (type: string, listener: (event: unknown) => void) => listeners.set(type, listener),
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  }
  const store = cacheStorage(entries)
  const script = await (await workerResponse(bundle)).text()
  new Function('self', 'caches', 'fetch', 'location', script)(
    self,
    store.storage,
    (request: Request) => answer.current(request),
    new URL(ORIGIN),
  )
  const lifecycle = async (type: 'install' | 'activate') => {
    const work: Promise<unknown>[] = []
    const event: LifecycleEvent = { waitUntil: promise => void work.push(promise) }
    listeners.get(type)?.(event)
    await Promise.all(work)
  }
  const pending: Promise<unknown>[] = []
  const dispatch = (path: string, mode?: 'navigate', cache?: RequestCache) =>
    new Promise<Response>(resolve => {
      const request = new Request(ORIGIN + path)
      if (mode) Object.defineProperty(request, 'mode', { value: mode })
      if (cache) Object.defineProperty(request, 'cache', { value: cache })
      const event: FetchEvent = {
        request,
        respondWith: response => void response.then(resolve),
        waitUntil: work => void pending.push(work),
      }
      listeners.get('fetch')?.(event)
    })
  const settle = async () => {
    while (pending.length) await Promise.all(pending.splice(0))
  }
  return {
    navigate: (path: string, cache?: RequestCache) => dispatch(path, 'navigate', cache),
    fetchAsset: (path: string) => dispatch(path),
    settle,
    install: () => lifecycle('install'),
    activate: () => lifecycle('activate'),
    entries: store.entries,
    added: store.added,
  }
}

const page = (body: string, status = 200) => async () => Object.defineProperty(new Response(body, { status }), 'type', { value: 'basic' })

const assetOf = (body: string) => {
  const bytes = new TextEncoder().encode(body)
  return { type: 'text/javascript', body: bytes, encoded: createEncodedCache(bytes) }
}

test('cached shell serves immediately stale-while-revalidate, falls back when offline, and evicts on 426', async () => {
  const answer = { current: page('fresh shell') }
  const { navigate, settle } = await startWorker(answer)
  expect(await (await navigate('/')).text()).toBe('fresh shell')

  answer.current = page('', 503)
  expect(await (await navigate('/?view=thread&id=garden')).text()).toBe('fresh shell')
  await settle()

  answer.current = () => Promise.reject(new TypeError('offline'))
  expect(await (await navigate('/')).text()).toBe('fresh shell')
  await settle()

  answer.current = page('updated shell')
  expect(await (await navigate('/')).text()).toBe('fresh shell')
  await settle()
  expect(await (await navigate('/')).text()).toBe('updated shell')
  await settle()

  answer.current = page('Update sand on your PC', 426)
  await navigate('/')
  await settle()
  const outdated = await navigate('/')
  expect([outdated.status, await outdated.text()]).toEqual([426, 'Update sand on your PC'])
})

test('install precaches only eager entry assets, caches lazy chunks on first fetch, and prunes only stale assets', async () => {
  const bundle: Bundle = {
    entry: '/assets/app-1.js',
    preload: ['/assets/chunk-shared.js'],
    assets: new Map([
      ['/assets/app-1.js', assetOf('entry')],
      ['/assets/chunk-shared.js', assetOf('shared')],
      ['/assets/chunk-mermaid.js', assetOf('mermaid')],
    ]),
    bundled: [],
    problems: [],
    failed: {},
  }
  const existing = new Map<string, Response>([['/assets/chunk-old.js', new Response('old')]])
  let fetches = 0
  const answer = {
    current: async (request: Request) => {
      fetches++
      return Object.defineProperty(
        new Response(`body:${new URL(request.url).pathname}`, { headers: { 'cache-control': 'public, max-age=31536000, immutable' } }),
        'type',
        { value: 'basic' },
      )
    },
  }

  const worker = await startWorker(answer, bundle, existing)
  await worker.install()
  expect(worker.added).toEqual([['/assets/app-1.js', '/assets/chunk-shared.js']])
  expect(worker.entries.has('/assets/chunk-mermaid.js')).toBe(false)

  expect(await (await worker.fetchAsset('/assets/chunk-mermaid.js')).text()).toBe('body:/assets/chunk-mermaid.js')
  expect(await (await worker.fetchAsset('/assets/chunk-mermaid.js')).text()).toBe('body:/assets/chunk-mermaid.js')
  expect(fetches).toBe(1)

  await worker.activate()
  expect(worker.entries.has('/assets/chunk-old.js')).toBe(false)
  expect(worker.entries.has('/assets/chunk-mermaid.js')).toBe(true)
})

test('reload navigation bypasses cached shell and a 404 asset evicts cached shell', async () => {
  const answer = { current: page('v1 shell') }
  const { navigate, fetchAsset, entries } = await startWorker(answer)
  expect(await (await navigate('/')).text()).toBe('v1 shell')

  answer.current = page('v2 shell')
  expect(await (await navigate('/', 'reload')).text()).toBe('v2 shell')
  expect(await (await navigate('/')).text()).toBe('v2 shell')

  answer.current = async () => new Response('missing', { status: 404 })
  expect((await fetchAsset('/assets/gone-chunk.js')).status).toBe(404)
  expect(entries.has('/')).toBe(false)

  answer.current = page('v3 shell')
  expect(await (await navigate('/')).text()).toBe('v3 shell')
})
