import type { Media } from '@sand/media/contract'
import { bytes } from '@sand/util'
import { expandHome, fromMsys } from '@sand/util/fs'
import { realpath, stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'

const MAX_MEDIA_BYTES = 512 * 1024 * 1024
const MAX_POSTER_BYTES = 10 * 1024 * 1024

const MEDIA_SRC_SELECTOR = 'video[src], audio[src], video source[src], audio source[src]'
const REMOTE_URL = /^(?:https?:|data:|blob:|\/\/)/i
const SIGNED_MEDIA_SHAPE = /^\/media\/[a-f0-9]{64}\.\d+\./
const FILE_URL = /^file:/i
const NETWORK_PATH = /^[\\/]{2}/

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
}

const VIDEO_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.3gp': 'video/3gpp',
}

const AUDIO_TYPES: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.weba': 'audio/webm',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
}

const IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
}

interface MediaKind {
  kind: 'video' | 'audio'
  mediaType: string
}

interface IngestedMedia extends MediaKind {
  hash: string
  url: string
}

interface ResolvedLocal {
  path: string
  real: string
  size: number
}

interface RewrittenMedia {
  html: string
  mediaHashes: string[]
}

function decodeHtmlEntities(value: string): string {
  if (!value.includes('&')) return value
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (full, body: string) => {
    const lower = body.toLowerCase()
    if (lower in NAMED_ENTITIES) return NAMED_ENTITIES[lower]!
    if (lower.startsWith('#x')) {
      const code = Number.parseInt(lower.slice(2), 16)
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full
    }
    if (lower.startsWith('#')) {
      const code = Number.parseInt(lower.slice(1), 10)
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full
    }
    return full
  })
}

function isRemoteSource(value: string): boolean {
  const trimmed = value.trim()
  return !trimmed || REMOTE_URL.test(trimmed)
}

function isNetworkPath(value: string): boolean {
  return NETWORK_PATH.test(value)
}

function splitFragment(raw: string): { target: string; fragment: string } {
  const hashIndex = raw.indexOf('#')
  if (hashIndex < 0) return { target: raw, fragment: '' }
  return { target: raw.slice(0, hashIndex), fragment: raw.slice(hashIndex) }
}

function stripQuery(raw: string): string | undefined {
  const queryIndex = raw.indexOf('?')
  return queryIndex > 0 ? raw.slice(0, queryIndex) : undefined
}

function tryDecode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function parseFileUrl(raw: string): string {
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    throw new Error(`Invalid file URL: ${raw}`)
  }
  const host = parsed.hostname.toLowerCase()
  if (host && host !== 'localhost') throw new Error(`Network media paths are not allowed: ${raw}`)
  const local = Bun.fileURLToPath(parsed)
  if (isNetworkPath(local)) throw new Error(`Network media paths are not allowed: ${raw}`)
  return local
}

function resolveLocalFile(raw: string, base: string): string {
  const trimmed = raw.trim()
  if (!trimmed || trimmed.includes('\0')) throw new Error(`Invalid local path: ${raw}`)
  if (FILE_URL.test(trimmed)) return parseFileUrl(trimmed)
  if (isNetworkPath(trimmed)) throw new Error(`Network paths are not allowed: ${raw}`)
  const resolved = expandHome(fromMsys(trimmed), base)
  if (isNetworkPath(resolved)) throw new Error(`Network paths are not allowed: ${raw}`)
  return resolved
}

function mediaKindOf(path: string): MediaKind | undefined {
  const ext = extname(path).toLowerCase()
  const video = VIDEO_TYPES[ext]
  if (video) return { kind: 'video', mediaType: video }
  const audio = AUDIO_TYPES[ext]
  if (audio) return { kind: 'audio', mediaType: audio }
  return undefined
}

function imageTypeOf(path: string): string | undefined {
  return IMAGE_TYPES[extname(path).toLowerCase()]
}

async function statLocalFile(full: string, display: string): Promise<ResolvedLocal | undefined> {
  const info = await stat(full).catch(() => undefined)
  if (!info) return undefined
  if (!info.isFile()) throw new Error(`${display} is not a regular file.`)
  const real = await realpath(full)
  if (isNetworkPath(real)) throw new Error(`Network paths are not allowed: ${display}`)
  return { path: full, real, size: info.size }
}

async function statAttributeCandidate(target: string, base: string): Promise<ResolvedLocal | undefined> {
  const withoutQuery = stripQuery(target)
  const rawCandidates = FILE_URL.test(target)
    ? [target, ...(withoutQuery ? [withoutQuery] : [])]
    : [...new Set([target, tryDecode(target), ...(withoutQuery ? [withoutQuery, tryDecode(withoutQuery)] : [])])]
  for (const candidate of rawCandidates) {
    const full = resolveLocalFile(candidate, base)
    const found = await statLocalFile(full, target)
    if (found) return found
  }
  return undefined
}

function signStored(media: Media, hash: string, name: string): string {
  if (!media.sign) throw new Error('Media signing is unavailable in this environment.')
  return media.sign(hash, name)
}

async function ingestResolvedFile(found: ResolvedLocal, display: string, media: Media): Promise<IngestedMedia> {
  const kind = mediaKindOf(found.path)
  const realKind = mediaKindOf(found.real)
  if (!kind || !realKind) throw new Error(`${display} is not a supported video or audio file.`)
  if (found.size === 0) throw new Error(`${found.path} is empty.`)
  if (found.size > MAX_MEDIA_BYTES) throw new Error(`${found.path} is larger than ${bytes(MAX_MEDIA_BYTES)}. Use a smaller file.`)
  const stored = await media.putFile(found.real, realKind.mediaType)
  return { ...realKind, hash: stored.hash, url: signStored(media, stored.hash, basename(found.path)) }
}

async function ingestDirectFile(rawPath: string, cwd: string, media: Media): Promise<IngestedMedia> {
  const full = resolveLocalFile(rawPath, cwd)
  const found = await statLocalFile(full, rawPath)
  if (!found) throw new Error(`There is no file at ${full}. Write the page there first, or pass its HTML as html.`)
  return ingestResolvedFile(found, rawPath, media)
}

async function ingestMediaAttribute(rawAttr: string, base: string, media: Media): Promise<{ url: string; hash: string }> {
  const decoded = decodeHtmlEntities(rawAttr).trim()
  const { target, fragment } = splitFragment(decoded)
  if (target.startsWith('/media/')) {
    const verified = media.verify?.(target)
    if (verified) return { url: `${signStored(media, verified.hash, verified.name)}${fragment}`, hash: verified.hash }
    if (SIGNED_MEDIA_SHAPE.test(target)) throw new Error(`Invalid or untrusted media URL: ${decoded}`)
  }
  const found = await statAttributeCandidate(target, base)
  if (!found) {
    const expected = resolveLocalFile(stripQuery(target) ?? target, base)
    throw new Error(`The page references the media file ${decoded}, and there is no file at ${expected}.`)
  }
  const ingested = await ingestResolvedFile(found, decoded, media)
  return { url: `${ingested.url}${fragment}`, hash: ingested.hash }
}

async function inlinePoster(rawAttr: string, base: string): Promise<string | undefined> {
  const decoded = decodeHtmlEntities(rawAttr).trim()
  const { target } = splitFragment(decoded)
  const found = await statAttributeCandidate(target, base)
  if (!found) return undefined
  const mediaType = imageTypeOf(found.path)
  const realType = imageTypeOf(found.real)
  if (!mediaType || !realType) throw new Error(`${decoded} is not a supported image file.`)
  if (found.size > MAX_POSTER_BYTES) throw new Error(`${found.path} is larger than ${bytes(MAX_POSTER_BYTES)}. Use a smaller image.`)
  const encoded = (await Bun.file(found.real).bytes()).toBase64()
  return `data:${realType};base64,${encoded}`
}

function collectSources(html: string): { mediaSources: string[]; posters: string[] } {
  const mediaSources = new Set<string>()
  const posters = new Set<string>()
  const addMedia = (value: string | null) => {
    if (value && !isRemoteSource(decodeHtmlEntities(value))) mediaSources.add(value)
  }
  new HTMLRewriter()
    .on(MEDIA_SRC_SELECTOR, { element: el => addMedia(el.getAttribute('src')) })
    .on('video[poster]', {
      element: el => {
        const poster = el.getAttribute('poster')
        if (poster && !isRemoteSource(decodeHtmlEntities(poster))) posters.add(poster)
      },
    })
    .transform(html)
  return { mediaSources: [...mediaSources], posters: [...posters] }
}

async function rewriteLocalMedia(html: string, base: string, media: Media): Promise<RewrittenMedia> {
  if (!/<(?:video|audio)\b/i.test(html)) return { html, mediaHashes: [] }
  const { mediaSources, posters } = collectSources(html)
  const [rewrittenMedia, rewrittenPosters] = await Promise.all([
    Promise.all(mediaSources.map(async src => [src, await ingestMediaAttribute(src, base, media)] as const)),
    Promise.all(posters.map(async poster => [poster, await inlinePoster(poster, base)] as const)),
  ])
  const mediaMap = new Map(rewrittenMedia.map(([src, item]) => [src, item.url]))
  const mediaHashes = [...new Set(rewrittenMedia.map(([, item]) => item.hash))]
  const posterMap = new Map(rewrittenPosters.filter((entry): entry is [string, string] => entry[1] !== undefined))

  const rewritten = new HTMLRewriter()
    .on('video', {
      element: el => {
        const src = el.getAttribute('src')
        const nextSrc = src ? mediaMap.get(src) : undefined
        if (nextSrc) el.setAttribute('src', nextSrc)
        const poster = el.getAttribute('poster')
        const nextPoster = poster ? posterMap.get(poster) : undefined
        if (nextPoster) el.setAttribute('poster', nextPoster)
        if (!el.hasAttribute('playsinline')) el.setAttribute('playsinline', '')
        if (!el.hasAttribute('preload')) el.setAttribute('preload', 'metadata')
      },
    })
    .on('audio', {
      element: el => {
        const src = el.getAttribute('src')
        const nextSrc = src ? mediaMap.get(src) : undefined
        if (nextSrc) el.setAttribute('src', nextSrc)
        if (!el.hasAttribute('preload')) el.setAttribute('preload', 'metadata')
      },
    })
    .on('video source[src], audio source[src]', {
      element: el => {
        const src = el.getAttribute('src')
        const nextSrc = src ? mediaMap.get(src) : undefined
        if (nextSrc) el.setAttribute('src', nextSrc)
      },
    })
    .transform(html)

  return { html: rewritten, mediaHashes }
}

function refreshVerifiedMediaUrls(html: string, media: Media): string {
  if (!media.verify || !media.sign || !html.includes('/media/') || !/<(?:video|audio)\b/i.test(html)) return html
  return new HTMLRewriter()
    .on(MEDIA_SRC_SELECTOR, {
      element: el => {
        const raw = el.getAttribute('src')
        if (!raw) return
        const { target, fragment } = splitFragment(decodeHtmlEntities(raw).trim())
        const verified = media.verify?.(target)
        if (verified) el.setAttribute('src', `${media.sign!(verified.hash, verified.name)}${fragment}`)
      },
    })
    .transform(html)
}

function collectVerifiedMediaUrls(html: string, media: Media): { hashes: Set<string>; rewrite: (origin: string) => string } {
  const hashes = new Set<string>()
  if (!media.verify || !html.includes('/media/') || !/<(?:video|audio)\b/i.test(html)) {
    return { hashes, rewrite: () => html }
  }
  new HTMLRewriter()
    .on(MEDIA_SRC_SELECTOR, {
      element: el => {
        const raw = el.getAttribute('src')
        if (!raw) return
        const { target } = splitFragment(decodeHtmlEntities(raw).trim())
        const verified = media.verify?.(target)
        if (verified) hashes.add(verified.hash)
      },
    })
    .transform(html)

  const rewrite = (origin: string) =>
    new HTMLRewriter()
      .on(MEDIA_SRC_SELECTOR, {
        element: el => {
          const raw = el.getAttribute('src')
          if (!raw) return
          const { target, fragment } = splitFragment(decodeHtmlEntities(raw).trim())
          const verified = media.verify?.(target)
          if (verified) el.setAttribute('src', `${origin}${target}${fragment}`)
        },
      })
      .transform(html)

  return { hashes, rewrite }
}

export {
  MAX_MEDIA_BYTES,
  collectVerifiedMediaUrls,
  ingestDirectFile,
  mediaKindOf,
  refreshVerifiedMediaUrls,
  resolveLocalFile,
  rewriteLocalMedia,
  type IngestedMedia,
  type MediaKind,
  type RewrittenMedia,
}
