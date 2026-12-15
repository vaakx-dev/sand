import { afterEach, expect, test } from 'bun:test'
import { ReleaseFinder } from '../src/github/release'

const STAMP_URL = 'https://github.example/v1.2.0/sand-build.json'
const NEXT_STAMP_URL = 'https://github.example/v1.3.0/sand-build.json'
const APK_URL = 'https://github.example/v1.2.0/sand.apk'
const BUNDLE_SHA = 'a'.repeat(64)
const APK_SHA = 'b'.repeat(64)

const stamp = { id: 'abc1234', time: 1_700_000_000_000, commit: 'f00dfeed', committedAt: 1_764_000_000_000, hash: 'abc1234', modules: 'm', links: {}, bun: '1.3.0' }
const nextStamp = { ...stamp, id: 'def5678', commit: 'cafebabe', committedAt: 1_765_000_000_000, hash: 'def5678' }

function manifest(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    tag: 'v1.2.0',
    name: 'v1.2.0',
    publishedAt: 1_764_000_000_000,
    build: stamp,
    bundle: { size: 4096, sha256: BUNDLE_SHA },
    catalog: true,
    android: { sha256: APK_SHA.toUpperCase() },
    ...overrides,
  }
}

function isManifestUrl(url: string) {
  return url.endsWith('/sand-release.json')
}

function asset(name: string, url: string, digest?: string) {
  return { name, browser_download_url: url, size: 10, digest }
}

function release(assets: ReturnType<typeof asset>[], tag = 'v1.2.0', stampUrl = STAMP_URL) {
  return {
    tag_name: tag,
    name: tag,
    draft: false,
    published_at: '2025-11-24T10:00:00Z',
    html_url: `https://github.example/releases/${tag}`,
    assets: [asset('sand.tar.gz', `https://github.example/${tag}/sand.tar.gz`), asset('sand-build.json', stampUrl), ...assets],
  }
}

const realFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = realFetch
})

function mockFetch(handler: (url: string, headers: Headers) => Response | Promise<Response>) {
  globalThis.fetch = Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit) => handler(String(input), new Headers(init?.headers)),
    { preconnect: realFetch.preconnect },
  )
}

function serveGithub(releases: unknown[]) {
  mockFetch(url => {
    if (isManifestUrl(url)) return new Response(null, { status: 404 })
    return Response.json(url === STAMP_URL ? stamp : releases)
  })
}

test('static manifest resolves release, dev and nightly in one request without hitting api.github.com', async () => {
  const urls: string[] = []
  mockFetch(url => {
    urls.push(url)
    if (url === 'https://github.com/vaakx-dev/sand/releases/latest/download/sand-release.json') return Response.json(manifest())
    if (url === 'https://github.com/vaakx-dev/sand/releases/download/dev/sand-release.json') return Response.json(manifest({ tag: 'dev', name: 'Dev f00dfee', android: undefined }))
    if (url === 'https://github.com/vaakx-dev/sand/releases/download/nightly/sand-release.json') return Response.json(manifest({ tag: 'nightly', name: 'Nightly 2026-01-01', catalog: false }))
    throw new Error(`unexpected fetch: ${url}`)
  })

  const finder = new ReleaseFinder()
  const stable = await finder.find('release')
  const dev = await finder.find('dev')
  const nightly = await finder.find('nightly')

  expect(urls).toEqual([
    'https://github.com/vaakx-dev/sand/releases/latest/download/sand-release.json',
    'https://github.com/vaakx-dev/sand/releases/download/dev/sand-release.json',
    'https://github.com/vaakx-dev/sand/releases/download/nightly/sand-release.json',
  ])
  expect(stable).toEqual({
    channel: 'release',
    tag: 'v1.2.0',
    name: 'v1.2.0',
    publishedAt: 1_764_000_000_000,
    notesUrl: 'https://github.com/vaakx-dev/sand/releases/tag/v1.2.0',
    build: stamp,
    bundleUrl: 'https://github.com/vaakx-dev/sand/releases/download/v1.2.0/sand.tar.gz',
    bundleSize: 4096,
    bundleSha256: BUNDLE_SHA,
    catalogUrl: 'https://github.com/vaakx-dev/sand/releases/download/v1.2.0/sand-addons.json',
    android: {
      url: 'https://github.com/vaakx-dev/sand/releases/download/v1.2.0/sand.apk',
      sha256: APK_SHA,
      versionCode: 1_764_000_000,
    },
  })
  expect(dev.android).toBeUndefined()
  expect(dev.bundleUrl).toBe('https://github.com/vaakx-dev/sand/releases/download/dev/sand.tar.gz')
  expect(nightly.catalogUrl).toBeUndefined()
})

test('static manifest caches ETag and reuses the release on 304 without reparsing', async () => {
  const ifNoneMatch: (string | null)[] = []
  let calls = 0
  mockFetch((url, headers) => {
    expect(isManifestUrl(url)).toBe(true)
    expect(headers.get('cache-control')).toBe('no-cache')
    calls++
    const sent = headers.get('if-none-match')
    ifNoneMatch.push(sent)
    if (calls === 1) return Response.json(manifest(), { headers: { etag: '"m-1"' } })
    if (calls === 2 && sent === '"m-1"') return new Response(null, { status: 304 })
    return Response.json(manifest({ tag: 'v1.3.0', name: 'v1.3.0', build: nextStamp }), { headers: { etag: '"m-2"' } })
  })

  const finder = new ReleaseFinder()
  const first = await finder.find('release')
  const second = await finder.find('release')
  const third = await finder.find('release')

  expect(ifNoneMatch).toEqual([null, '"m-1"', '"m-1"'])
  expect(second).toEqual(first)
  expect(third.tag).toBe('v1.3.0')
  expect(third.build.id).toBe('def5678')
})

test('an API 304 reuses its own stamp, not a different build from an intervening static check', async () => {
  let checks = 0
  mockFetch((url, headers) => {
    if (isManifestUrl(url)) return ++checks === 2 ? Response.json(manifest()) : new Response(null, { status: 404 })
    if (url === NEXT_STAMP_URL) return Response.json(nextStamp)
    if (headers.has('if-none-match')) return new Response(null, { status: 304 })
    return Response.json([release([], 'v1.3.0', NEXT_STAMP_URL)], { headers: { etag: '"api-1"' } })
  })
  const finder = new ReleaseFinder()
  expect((await finder.find('release')).build.id).toBe(nextStamp.id)
  expect((await finder.find('release')).build.id).toBe(stamp.id)
  expect((await finder.find('release')).build.id).toBe(nextStamp.id)
})

test('a malformed static manifest rejects instead of silently falling back', async () => {
  mockFetch(() => Response.json({ tag: 'dev' }))

  await expect(new ReleaseFinder().find('dev')).rejects.toThrow('not a sand release manifest')
})

test('api.github.com fallback backs off until x-ratelimit-reset instead of hammering GitHub', async () => {
  let apiCalls = 0
  const resetSeconds = Math.ceil((Date.now() + 120_000) / 1000)
  mockFetch(url => {
    if (isManifestUrl(url)) return new Response(null, { status: 404 })
    apiCalls++
    return new Response(null, {
      status: 403,
      headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(resetSeconds) },
    })
  })

  const finder = new ReleaseFinder()
  await expect(finder.find('dev')).rejects.toThrow('limiting how often this network can ask')
  await expect(finder.find('dev')).rejects.toThrow('limiting how often this network can ask')
  expect(apiCalls).toBe(1)
})

test('a release that ships the Android app offers its APK, checksum and version code', async () => {
  serveGithub([release([asset('sand.apk', APK_URL, 'sha256:ABCDEF')])])

  expect((await new ReleaseFinder().find('release')).android).toEqual({ url: APK_URL, sha256: 'abcdef', versionCode: 1_764_000_000 })
})

test('a release without an APK offers no Android update', async () => {
  serveGithub([release([])])

  expect((await new ReleaseFinder().find('release')).android).toBeUndefined()
})

test('repeat checks send If-None-Match and reuse the cached release on 304 without re-fetching the stamp', async () => {
  const ifNoneMatch: (string | null)[] = []
  let stampCalls = 0
  mockFetch((url, headers) => {
    if (isManifestUrl(url)) return new Response(null, { status: 404 })
    if (url === STAMP_URL) {
      stampCalls++
      return Response.json(stamp)
    }
    const sent = headers.get('if-none-match')
    ifNoneMatch.push(sent)
    if (sent === '"etag-1"') return new Response(null, { status: 304 })
    return Response.json([release([])], { headers: { etag: '"etag-1"' } })
  })

  const finder = new ReleaseFinder()
  const first = await finder.find('release')
  const second = await finder.find('release')

  expect(ifNoneMatch).toEqual([null, '"etag-1"'])
  expect(stampCalls).toBe(1)
  expect(second).toEqual(first)
})

test('a 200 with a new ETag refreshes the cache and fetches the updated stamp', async () => {
  const ifNoneMatch: (string | null)[] = []
  let apiCalls = 0
  let stampCalls = 0
  mockFetch((url, headers) => {
    if (isManifestUrl(url)) return new Response(null, { status: 404 })
    if (url === STAMP_URL) {
      stampCalls++
      return Response.json(stamp)
    }
    if (url === NEXT_STAMP_URL) {
      stampCalls++
      return Response.json(nextStamp)
    }
    apiCalls++
    const sent = headers.get('if-none-match')
    ifNoneMatch.push(sent)
    if (apiCalls === 1) return Response.json([release([])], { headers: { etag: '"etag-1"' } })
    if (apiCalls === 2) return Response.json([release([], 'v1.3.0', NEXT_STAMP_URL)], { headers: { etag: '"etag-2"' } })
    return new Response(null, { status: 304 })
  })

  const finder = new ReleaseFinder()
  const first = await finder.find('release')
  const second = await finder.find('release')
  const third = await finder.find('release')

  expect(ifNoneMatch).toEqual([null, '"etag-1"', '"etag-2"'])
  expect(stampCalls).toBe(2)
  expect(first.tag).toBe('v1.2.0')
  expect(first.build.id).toBe('abc1234')
  expect(second.tag).toBe('v1.3.0')
  expect(second.build.id).toBe('def5678')
  expect(third).toEqual(second)
})

test('a 304 still fetches the stamp when a previous stamp fetch failed', async () => {
  let stampCalls = 0
  mockFetch((url, headers) => {
    if (isManifestUrl(url)) return new Response(null, { status: 404 })
    if (url === STAMP_URL) {
      stampCalls++
      if (stampCalls === 1) return new Response(null, { status: 500 })
      return Response.json(stamp)
    }
    if (headers.get('if-none-match') === '"etag-1"') return new Response(null, { status: 304 })
    return Response.json([release([])], { headers: { etag: '"etag-1"' } })
  })

  const finder = new ReleaseFinder()
  await expect(finder.find('release')).rejects.toThrow()
  const recovered = await finder.find('release')
  const cached = await finder.find('release')

  expect(stampCalls).toBe(2)
  expect(recovered.build.id).toBe('abc1234')
  expect(cached).toEqual(recovered)
})

test('a 404 or a 200 without an ETag drops the cached ETag', async () => {
  const ifNoneMatch: (string | null)[] = []
  let apiCalls = 0
  mockFetch((url, headers) => {
    if (isManifestUrl(url)) return new Response(null, { status: 404 })
    if (url === STAMP_URL) return Response.json(stamp)
    apiCalls++
    ifNoneMatch.push(headers.get('if-none-match'))
    if (apiCalls === 1) return Response.json(release([]), { headers: { etag: '"etag-1"' } })
    if (apiCalls === 2) return Response.json(release([]))
    if (apiCalls === 3) return Response.json(release([]), { headers: { etag: '"etag-2"' } })
    if (apiCalls === 4) return new Response(null, { status: 404 })
    return Response.json(release([]))
  })

  const finder = new ReleaseFinder()
  await finder.find('dev')
  await finder.find('dev')
  await finder.find('dev')
  await expect(finder.find('dev')).rejects.toThrow()
  await finder.find('dev')

  expect(ifNoneMatch).toEqual([null, '"etag-1"', null, '"etag-2"', null])
})
