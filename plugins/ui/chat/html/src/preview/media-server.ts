import type { Media } from '@sand/media/contract'
import { mediaHashesIn, rewriteMediaUrls } from '../page/media-url'

const HASH_FROM_PATH = /^\/media\/([a-f0-9]{64})\./

interface PreviewMedia {
  html: string
  close(): void
}

function startPreviewMedia(html: string, media?: Media): PreviewMedia {
  if (!media?.serve) return { html, close: () => {} }
  const allowed = new Set(mediaHashesIn(html))
  if (!allowed.size) return { html, close: () => {} }

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('method not allowed', { status: 405 })
      const hash = HASH_FROM_PATH.exec(new URL(request.url).pathname)?.[1]
      if (!hash || !allowed.has(hash)) return new Response('not found', { status: 404 })
      return media.serve?.(hash, request) ?? new Response('not found', { status: 404 })
    },
  })

  const origin = `http://127.0.0.1:${server.port}`
  return {
    html: rewriteMediaUrls(html, ({ path }) => `${origin}${path}`),
    close: () => server.stop(true),
  }
}

export { startPreviewMedia, type PreviewMedia }
