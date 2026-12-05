import { afterEach, expect, test } from 'bun:test'
import { ReleaseFinder } from '../src/github/release'

const STAMP_URL = 'https://github.example/v1.2.0/sand-build.json'
const NEXT_STAMP_URL = 'https://github.example/v1.3.0/sand-build.json'
const APK_URL = 'https://github.example/v1.2.0/sand.apk'

const stamp = { id: 'abc1234', time: 1_700_000_000_000, commit: 'f00dfeed', committedAt: 1_764_000_000_000, hash: 'abc1234', modules: 'm', links: {}, bun: '1.3.0' }
const nextStamp = { ...stamp, id: 'def5678', commit: 'cafebabe', committedAt: 1_765_000_000_000, hash: 'def5678' }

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
  mockFetch(url => Response.json(url === STAMP_URL ? stamp : releases))
}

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
