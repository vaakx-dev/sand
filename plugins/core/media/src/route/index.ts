import type { RouteHandler } from '@sand/server/contract'
import { mediaPath } from '../contract'
import type { Tokens } from '@sand/util/host'
import type { Store } from '../store'
import { servedType } from '../store/types'
import { askedHeight, type Sized } from './sized'

const RANGE = /^bytes=(\d*)-(\d*)$/

const rangeOf = (header: string | null, size: number) => {
  const match = RANGE.exec(header ?? '')
  if (!match) return undefined
  const [, from = '', to = ''] = match
  if (!from && !to) return undefined
  if (size === 0) return { start: 1, end: 0 }
  if (!from) {
    const suffix = Number(to)
    return suffix > 0 ? { start: Math.max(0, size - suffix), end: size - 1 } : { start: 1, end: 0 }
  }
  const start = Number(from)
  const end = to ? Math.min(Number(to), size - 1) : size - 1
  return { start, end }
}

const served = (file: Bun.BunFile, range: string | null, headers: Record<string, string>, head: boolean) => {
  const asked = rangeOf(range, file.size)
  if (!asked) return new Response(head ? null : file, { headers: { ...headers, 'content-length': String(file.size) } })
  if (asked.start > asked.end || asked.start >= file.size)
    return new Response(head ? null : 'range not satisfiable', {
      status: 416,
      headers: { ...headers, 'content-type': 'text/plain; charset=utf-8', 'content-range': `bytes */${file.size}` },
    })
  const contentRange = `bytes ${asked.start}-${asked.end}/${file.size}`
  const length = String(asked.end - asked.start + 1)
  return new Response(head ? null : file.slice(asked.start, asked.end + 1), {
    status: 206,
    headers: { ...headers, 'content-range': contentRange, 'content-length': length },
  })
}

export const serveStored = (store: Store, hash: string, request: Request, extraHeaders: Record<string, string> = {}): Response | undefined => {
  const original = store.locate(hash)
  if (!original) return undefined
  const headers = {
    'content-type': servedType(original.extension),
    'accept-ranges': 'bytes',
    'x-content-type-options': 'nosniff',
    ...extraHeaders,
  }
  return served(Bun.file(original.path), request.headers.get('range'), headers, request.method === 'HEAD')
}

export const mediaRoute =
  (store: Store, tokens: Tokens, sized: Sized): RouteHandler =>
  async request => {
    const url = new URL(request.url)
    const checked = tokens.check(url.pathname.slice(mediaPath.length).split('/')[0] ?? '')
    if (!checked) return new Response('this link is not valid or has expired', { status: 403 })
    const original = store.locate(checked.hash)
    if (!original) return new Response('not found', { status: 404 })
    const height = askedHeight(url.searchParams.get('h'))
    const variant = height ? await sized(checked.hash, original, height) : undefined
    const seconds = Math.max(0, Math.floor((checked.expires - Date.now()) / 1000))
    const file = variant ?? Bun.file(original.path)
    const headers = {
      'content-type': variant ? 'image/webp' : servedType(original.extension),
      'accept-ranges': 'bytes',
      'cache-control': `private, max-age=${seconds}`,
      'x-content-type-options': 'nosniff',
    }
    return served(file, request.headers.get('range'), headers, request.method === 'HEAD')
  }
