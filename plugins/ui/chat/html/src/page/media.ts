import type { Media } from '@sand/media/contract'
import { bytes } from '@sand/util'
import { expandHome, fromMsys } from '@sand/util/fs'
import { realpath, stat } from 'node:fs/promises'
import { basename, extname, isAbsolute, resolve } from 'node:path'

const MAX_MEDIA_BYTES = 512 * 1024 * 1024
const MAX_POSTER_BYTES = 10 * 1024 * 1024

const REMOTE_URL = /^(?:https?:|data:|blob:|\/\/)/i
const SIGNED_MEDIA = /^\/media\//
const FILE_URL = /^file:/i
const NETWORK_PATH = /^[\\/]{2}/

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
  url: string
}

interface ResolvedLocal {
  path: string
  real: string
  size: number
}

function isRemoteSource(value: string): boolean {
  const trimmed = value.trim()
  return !trimmed || REMOTE_URL.test(trimmed) || SIGNED_MEDIA.test(trimmed)
}

function isNetworkPath(value: string): boolean {
  return NETWORK_PATH.test(value)
}

function splitFragment(raw: string): { target: string; fragment: string } {
  const hashIndex = raw.indexOf('#')
  if (hashIndex < 0) return { target: raw, fragment: '' }
  return { target: raw.slice(0, hashIndex), fragment: raw.slice(hashIndex) }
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
  const normalized = fromMsys(trimmed)
  const resolved = normalized.startsWith('~') ? expandHome(normalized, base) : isAbsolute(normalized) ? normalized : resolve(base, normalized)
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

async function statCandidate(target: string, base: string): Promise<ResolvedLocal | undefined> {
  const candidates = FILE_URL.test(target) ? [target] : [...new Set([target, tryDecode(target)])]
  for (const candidate of candidates) {
    const full = resolveLocalFile(candidate, base)
    const info = await stat(full).catch(() => undefined)
    if (!info) continue
    if (!info.isFile()) throw new Error(`${target} is not a regular file.`)
    const real = await realpath(full)
    if (isNetworkPath(real)) throw new Error(`Network paths are not allowed: ${target}`)
    return { path: full, real, size: info.size }
  }
  return undefined
}

function signStored(media: Media, hash: string, name: string): string {
  if (!media.sign) throw new Error('Media signing is unavailable in this environment.')
  return media.sign(hash, name)
}

async function ingestMediaFile(raw: string, base: string, media: Media): Promise<IngestedMedia> {
  const { target, fragment } = splitFragment(raw.trim())
  const found = await statCandidate(target, base)
  if (!found) {
    const expected = resolveLocalFile(target, base)
    throw new Error(`The page references the media file ${raw}, and there is no file at ${expected}.`)
  }
  const kind = mediaKindOf(found.path)
  const realKind = mediaKindOf(found.real)
  if (!kind || !realKind) throw new Error(`${raw} is not a supported video or audio file.`)
  if (found.size === 0) throw new Error(`${found.path} is empty.`)
  if (found.size > MAX_MEDIA_BYTES) throw new Error(`${found.path} is larger than ${bytes(MAX_MEDIA_BYTES)}. Use a smaller file.`)
  const stored = await media.putFile(found.real, kind.mediaType)
  return { ...kind, url: `${signStored(media, stored.hash, basename(found.path))}${fragment}` }
}

async function inlinePoster(raw: string, base: string): Promise<string | undefined> {
  const { target } = splitFragment(raw.trim())
  const found = await statCandidate(target, base)
  if (!found) return undefined
  const mediaType = imageTypeOf(found.path)
  const realType = imageTypeOf(found.real)
  if (!mediaType || !realType) throw new Error(`${raw} is not a supported image file.`)
  if (found.size > MAX_POSTER_BYTES) throw new Error(`${found.path} is larger than ${bytes(MAX_POSTER_BYTES)}. Use a smaller image.`)
  const encoded = (await Bun.file(found.real).bytes()).toBase64()
  return `data:${mediaType};base64,${encoded}`
}

function collectSources(html: string): { mediaSources: string[]; posters: string[] } {
  const mediaSources = new Set<string>()
  const posters = new Set<string>()
  const addMedia = (value: string | null) => {
    if (value && !isRemoteSource(value)) mediaSources.add(value)
  }
  new HTMLRewriter()
    .on('video[src]', { element: el => addMedia(el.getAttribute('src')) })
    .on('audio[src]', { element: el => addMedia(el.getAttribute('src')) })
    .on('source[src]', { element: el => addMedia(el.getAttribute('src')) })
    .on('video[poster]', {
      element: el => {
        const poster = el.getAttribute('poster')
        if (poster && !isRemoteSource(poster)) posters.add(poster)
      },
    })
    .transform(html)
  return { mediaSources: [...mediaSources], posters: [...posters] }
}

async function rewriteLocalMedia(html: string, base: string, media: Media): Promise<string> {
  if (!/<(?:video|audio|source)\b/i.test(html)) return html
  const { mediaSources, posters } = collectSources(html)
  const [rewrittenMedia, rewrittenPosters] = await Promise.all([
    Promise.all(mediaSources.map(async src => [src, (await ingestMediaFile(src, base, media)).url] as const)),
    Promise.all(posters.map(async poster => [poster, await inlinePoster(poster, base)] as const)),
  ])
  const mediaMap = new Map(rewrittenMedia)
  const posterMap = new Map(rewrittenPosters.filter((entry): entry is [string, string] => entry[1] !== undefined))

  return new HTMLRewriter()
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
    .on('source[src]', {
      element: el => {
        const src = el.getAttribute('src')
        const nextSrc = src ? mediaMap.get(src) : undefined
        if (nextSrc) el.setAttribute('src', nextSrc)
      },
    })
    .transform(html)
}

export { MAX_MEDIA_BYTES, ingestMediaFile, mediaKindOf, resolveLocalFile, rewriteLocalMedia, type IngestedMedia, type MediaKind }
