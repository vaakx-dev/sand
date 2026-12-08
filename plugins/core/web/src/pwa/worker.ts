import { ASSETS, type Bundle } from '../bundle/build'
import { SHARE_LANDING, SHARE_PATH, SHARED_DATABASE, SHARED_KEY, SHARED_STORE, SHELL_CACHE } from '../contract'
import { createTextCache } from '../page/response'
import { offlinePage } from './offline'

const eagerAssets = ({ entry, preload }: Bundle) => (entry ? [entry, ...preload] : [...preload])

const workerScript = (eager: string[], known: string[]) => `const offline = ${JSON.stringify(offlinePage)}
const eager = ${JSON.stringify(eager)}
const known = ${JSON.stringify(known)}
const store = ${JSON.stringify(SHELL_CACHE)}
const options = { ignoreVary: true }

const isAsset = url => url.origin === location.origin && url.pathname.startsWith(${JSON.stringify(ASSETS)})
const isFresh = response => response.ok && response.type === 'basic' && /immutable/.test(response.headers.get('cache-control') || '')

const precache = async () => {
  const cache = await caches.open(store)
  const kept = new Set((await cache.keys()).map(key => new URL(key.url).pathname))
  await cache.addAll(eager.filter(asset => !kept.has(asset)))
}

const prune = async () => {
  const cache = await caches.open(store)
  const wanted = new Set(known)
  const stale = (await cache.keys()).filter(key => isAsset(new URL(key.url)) && !wanted.has(new URL(key.url).pathname))
  await Promise.all(stale.map(key => cache.delete(key)))
}

self.addEventListener('install', event => event.waitUntil(precache().then(() => self.skipWaiting())))

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key !== store).map(key => caches.delete(key))))
      .then(prune)
      .then(() => self.clients.claim()),
  )
})

const asset = async request => {
  const cache = await caches.open(store)
  const hit = await cache.match(request, options)
  if (hit) return hit
  const response = await fetch(request)
  if (isFresh(response)) await cache.put(request, response.clone())
  else if (response.status === 404) await cache.delete('/', options)
  return response
}

const offlineResponse = () =>
  new Response(offline, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } })

const isShellPath = request => new URL(request.url).pathname === '/'
const isShell = (request, response) => response.ok && response.type === 'basic' && !response.redirected && isShellPath(request)
const isUnserved = response => !response || response.status >= 500

const revalidate = async (cache, request) => {
  const response = await fetch(request).catch(() => undefined)
  if (!response) return
  if (isShell(request, response)) await cache.put('/', response.clone())
  else if (response.status >= 400 && response.status < 500) await cache.delete('/', options)
}

const navigate = async (request, event) => {
  const cache = await caches.open(store)
  if (isShellPath(request) && request.cache !== 'reload') {
    const cached = await cache.match('/', options)
    if (cached) {
      event.waitUntil(revalidate(cache, request))
      return cached
    }
  }
  const response = await fetch(request).catch(() => undefined)
  if (isUnserved(response)) return (await cache.match('/', options)) || response || offlineResponse()
  if (isShell(request, response)) await cache.put('/', response.clone())
  return response
}

const openShares = () =>
  new Promise((resolve, reject) => {
    const opening = indexedDB.open(${JSON.stringify(SHARED_DATABASE)}, 1)
    opening.onupgradeneeded = () => opening.result.createObjectStore(${JSON.stringify(SHARED_STORE)})
    opening.onsuccess = () => resolve(opening.result)
    opening.onerror = () => reject(opening.error)
  })

const keepShare = async share => {
  const db = await openShares()
  await new Promise((resolve, reject) => {
    const tx = db.transaction(${JSON.stringify(SHARED_STORE)}, 'readwrite')
    tx.objectStore(${JSON.stringify(SHARED_STORE)}).put(share, ${JSON.stringify(SHARED_KEY)})
    tx.oncomplete = resolve
    tx.onerror = () => reject(tx.error)
  })
  db.close()
}

const receiveShare = async request => {
  const form = await request.formData()
  const text = ['title', 'text', 'url'].map(field => form.get(field)).filter(value => typeof value === 'string' && value.trim()).join('\\n\\n')
  const files = form.getAll('files').filter(value => value instanceof File && value.size > 0)
  await keepShare({ text, files }).catch(() => {})
  return Response.redirect(${JSON.stringify(SHARE_LANDING)}, 303)
}

self.addEventListener('fetch', event => {
  const request = event.request
  if (request.method === 'POST' && new URL(request.url).pathname === ${JSON.stringify(SHARE_PATH)}) return event.respondWith(receiveShare(request))
  if (request.method !== 'GET') return
  if (request.mode === 'navigate') return event.respondWith(navigate(request, event))
  if (isAsset(new URL(request.url))) event.respondWith(asset(request))
})

const pages = () => self.clients.matchAll({ type: 'window', includeUncontrolled: true })

const watched = async () => (await pages()).some(page => page.visibilityState === 'visible' && page.focused)

const showPush = async notice => {
  if (await watched()) return
  await self.registration.showNotification(notice.title, { body: notice.body, tag: notice.tag, icon: '/icons/192x192.png', data: notice })
}

self.addEventListener('push', event => {
  event.waitUntil(showPush(event.data ? event.data.json() : { title: 'sand' }))
})

const addressOf = notice => {
  if (notice.thread) return '/?view=thread&id=' + encodeURIComponent(notice.thread)
  return notice.bot ? '/?view=bot&id=' + encodeURIComponent(notice.bot) : '/'
}

const openNotice = async notice => {
  const [page] = await pages()
  if (!page) return self.clients.openWindow(addressOf(notice))
  page.postMessage({ notice })
  return page.focus()
}

self.addEventListener('notificationclick', event => {
  event.notification.close()
  event.waitUntil(openNotice(event.notification.data || {}))
})
`

const serveWorker = createTextCache()

const workerHeaders = {
  'content-type': 'text/javascript; charset=utf-8',
  'cache-control': 'no-cache',
  'x-content-type-options': 'nosniff',
}

const workerResponse = (bundle: Bundle, request?: Request) =>
  serveWorker(workerScript(eagerAssets(bundle), [...bundle.assets.keys()]), request, workerHeaders)

export { workerResponse }
