import type { ImageBlock, ToolResultContent } from '@sand/chats/contract'
import type { Media } from '@sand/media/contract'
import { bytes } from '@sand/util'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { stored } from './file'
import { image, type ImageLimits } from './image'

interface VideoMetadata {
  duration?: number
  width?: number
  height?: number
  codec?: string
  fps?: number
  audioCodec?: string
}

interface ProbeStream {
  codec_type?: string
  codec_name?: string
  width?: number
  height?: number
  avg_frame_rate?: string
  r_frame_rate?: string
  duration?: string
}

interface ProbePayload {
  format?: { duration?: string }
  streams?: ProbeStream[]
}

interface VideoBinaries {
  ffmpeg: string | null
  ffprobe: string | null
}

const VIDEO_EXTENSIONS: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
  '3gp': 'video/3gpp',
}

const VIDEO_MIME_TYPES = new Set(['video/mp4', 'video/webm', 'video/quicktime', 'video/x-matroska', 'video/3gpp'])
const MAX_VIDEO_FRAMES = 6
const FRAME_EDGE = 1280
const PROBE_TIMEOUT_MS = 15_000
const EXTRACT_TIMEOUT_MS = 30_000

function extensionOf(path: string): string {
  return extname(path).slice(1).toLowerCase()
}

function videoMediaType(path: string, detected?: string): string | undefined {
  if (detected && VIDEO_MIME_TYPES.has(detected)) return detected
  return VIDEO_EXTENSIONS[extensionOf(path)]
}

function isVideo(path: string): boolean {
  return videoMediaType(path) !== undefined
}

function positiveNumber(value: string | undefined): number | undefined {
  if (!value) return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
}

function parseFrameRate(value: string | undefined): number | undefined {
  if (!value) return undefined
  const [rawNum, rawDen = '1'] = value.split('/')
  const num = Number(rawNum)
  const den = Number(rawDen)
  if (!Number.isFinite(num) || !Number.isFinite(den) || num <= 0 || den <= 0) return undefined
  return Math.round((num / den) * 100) / 100
}

function formatDuration(seconds: number): string {
  return seconds >= 60
    ? `${Math.floor(seconds / 60)}m${(seconds % 60).toFixed(1)}s`
    : `${seconds.toFixed(1)}s`
}

function parseProbe(output: string): VideoMetadata {
  const payload = JSON.parse(output) as ProbePayload
  const streams = payload.streams ?? []
  const video = streams.find(stream => stream.codec_type === 'video')
  const audio = streams.find(stream => stream.codec_type === 'audio')
  const duration = positiveNumber(payload.format?.duration) ?? positiveNumber(video?.duration)
  const fps = parseFrameRate(video?.avg_frame_rate) ?? parseFrameRate(video?.r_frame_rate)
  return {
    ...(duration !== undefined && { duration }),
    ...(video?.width && video?.height && { width: video.width, height: video.height }),
    ...(video?.codec_name && { codec: video.codec_name }),
    ...(fps !== undefined && { fps }),
    ...(audio?.codec_name && { audioCodec: audio.codec_name }),
  }
}

async function runCommand(binary: string, args: string[], timeoutMs: number): Promise<{ ok: boolean; stdout: string }> {
  const proc = Bun.spawn([binary, ...args], { stdout: 'pipe', stderr: 'ignore' })
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    proc.kill()
  }, timeoutMs)
  try {
    const [stdout, exitCode] = await Promise.all([new Response(proc.stdout).text(), proc.exited])
    return { ok: !timedOut && exitCode === 0, stdout }
  } finally {
    clearTimeout(timer)
  }
}

async function probeVideo(ffprobe: string | null, path: string): Promise<VideoMetadata> {
  if (!ffprobe) return {}
  const result = await runCommand(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', path], PROBE_TIMEOUT_MS).catch(() => undefined)
  if (!result?.ok || !result.stdout.trim()) return {}
  try {
    return parseProbe(result.stdout)
  } catch {
    return {}
  }
}

function timestampsFor(duration: number | undefined): number[] {
  if (!duration || duration <= 0) return [0]
  const count = Math.min(MAX_VIDEO_FRAMES, Math.max(1, Math.ceil(duration / 2)))
  const step = duration / (count + 1)
  return Array.from({ length: count }, (_, index) => Math.round(step * (index + 1) * 10) / 10)
}

function metadataSummary(name: string, size: number, mediaType: string, meta: VideoMetadata): string {
  const details = [
    bytes(size),
    mediaType,
    meta.duration !== undefined && formatDuration(meta.duration),
    meta.width && meta.height && `${meta.width}x${meta.height}`,
    meta.codec,
    meta.fps !== undefined && `${meta.fps} fps`,
    meta.audioCodec ? `audio: ${meta.audioCodec}` : undefined,
  ].filter(Boolean)
  return `Video: ${name} (${details.join(', ')})`
}

async function extractFrame(
  ffmpeg: string,
  path: string,
  at: number,
  outFile: string,
  media: Media,
  limits: ImageLimits,
): Promise<{ at: number; block: ImageBlock } | undefined> {
  const result = await runCommand(ffmpeg, ['-v', 'error', '-ss', String(at), '-i', path, '-frames:v', '1', '-q:v', '3', '-y', outFile], EXTRACT_TIMEOUT_MS).catch(
    () => undefined,
  )
  if (!result?.ok) return undefined
  const file = Bun.file(outFile)
  if (!(await file.exists()) || file.size === 0) return undefined
  const fitted = await image(await file.bytes(), basename(outFile), limits)
  if (!fitted) return undefined
  const block = stored(media, fitted)
  return block.type === 'image' ? { at, block } : undefined
}

function resolveBinaries(given?: Partial<VideoBinaries>): VideoBinaries {
  return {
    ffmpeg: given && 'ffmpeg' in given ? (given.ffmpeg ?? null) : Bun.which('ffmpeg'),
    ffprobe: given && 'ffprobe' in given ? (given.ffprobe ?? null) : Bun.which('ffprobe'),
  }
}

async function readVideo(media: Media, path: string, limits: ImageLimits, binaries?: Partial<VideoBinaries>): Promise<ToolResultContent[]> {
  const info = await stat(path).catch(() => undefined)
  if (!info?.isFile()) throw new Error(`File not found: ${path}`)
  const mediaType = videoMediaType(path) ?? 'video/mp4'
  const name = basename(path)
  const tools = resolveBinaries(binaries)
  const meta = await probeVideo(tools.ffprobe, path)
  const header = metadataSummary(name, info.size, mediaType, meta)

  if (!tools.ffmpeg) {
    return [{ type: 'text', text: `${header}. Cannot extract keyframes because ffmpeg is not installed on this host. Saved at ${path}.` }]
  }

  const timestamps = timestampsFor(meta.duration)
  const frameLimits: ImageLimits = { imageEdge: Math.min(limits.imageEdge, FRAME_EDGE), imageBytes: limits.imageBytes }
  const temp = await mkdtemp(join(tmpdir(), 'sand-video-'))
  try {
    const extracted = await Promise.all(
      timestamps.map((at, index) => extractFrame(tools.ffmpeg!, path, at, join(temp, `frame-${index + 1}.jpg`), media, frameLimits)),
    )
    const frames = extracted.filter((item): item is { at: number; block: ImageBlock } => item !== undefined)
    if (!frames.length) {
      return [{ type: 'text', text: `${header}. Could not extract keyframes from ${path}.` }]
    }
    const times = frames.map(frame => formatDuration(frame.at)).join(', ')
    const label = frames.length === 1 ? '1 keyframe' : `${frames.length} keyframes`
    return [{ type: 'text', text: `${header}. Extracted ${label} at ${times}.` }, ...frames.map(frame => frame.block)]
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}

export { isVideo, readVideo, videoMediaType, type VideoBinaries }
