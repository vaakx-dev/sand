import type { Media } from '@sand/media/contract'
import { collectVerifiedMediaUrls } from '../page/media'

interface PreviewMedia {
  html: string
  close(): void
}

function startPreviewMedia(html: string, media?: Media): PreviewMedia {
  if (!media?.serve || !media.verify) return { html, close: () => {} }
  const { hashes, rewrite } = collectVerifiedMediaUrls(html, media)
  if (!hashes.size) return { html, close: () => {} }

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('method not allowed', { status: 405 })
      const verified = media.verify?.(new URL(request.url).pathname)
      if (!verified || !hashes.has(verified.hash)) return new Response('not found', { status: 404 })
      return media.serve?.(verified.hash, request) ?? new Response('not found', { status: 404 })
    },
  })

  const origin = `http://127.0.0.1:${server.port}`
  return {
    html: rewrite(origin),
    close: () => server.stop(true),
  }
}

export { startPreviewMedia, type PreviewMedia }
