import { devicePaths } from '@sand/devices-contract'
import { mediaPath } from '@sand/media/contract'
import { afterEach, expect, test } from 'bun:test'
import { viaHttpRoute } from '../src/forward/http'

const cleanups: (() => void)[] = []

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})

test('viaHttpRoute forwards Range and If-Range headers and preserves 206 partial responses', async () => {
  const seen: { range: string | null; ifRange: string | null }[] = []
  const payload = 'abcdefghijklmnopqrstuvwxyz'

  const upstream = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      const range = request.headers.get('range')
      seen.push({ range, ifRange: request.headers.get('if-range') })
      if (range === 'bytes=4-9') {
        return new Response(payload.slice(4, 10), {
          status: 206,
          headers: {
            'content-type': 'video/mp4',
            'accept-ranges': 'bytes',
            'content-range': `bytes 4-9/${payload.length}`,
          },
        })
      }
      return new Response(payload, { headers: { 'content-type': 'video/mp4', 'accept-ranges': 'bytes' } })
    },
  })
  cleanups.push(() => void upstream.stop(true))

  const route = viaHttpRoute(() => upstream.url.origin)
  const url = new URL(`http://localhost${devicePaths.via}/peer-1${mediaPath}tok/clip.mp4`)
  const request = new Request(url, { headers: { range: 'bytes=4-9', 'if-range': '"etag-1"' } })
  const response = await route.handle({ request, url, address: '127.0.0.1' } as Parameters<typeof route.handle>[0])

  expect(seen).toEqual([{ range: 'bytes=4-9', ifRange: '"etag-1"' }])
  expect(response.status).toBe(206)
  expect(response.headers.get('accept-ranges')).toBe('bytes')
  expect(response.headers.get('content-range')).toBe('bytes 4-9/26')
  expect(await response.text()).toBe('efghij')
})
