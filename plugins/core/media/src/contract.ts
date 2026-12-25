import { request, schema, type } from '@sand/host-hub/contract'
import { service, type Dispose } from 'drydock'
import type { z } from 'zod'

export interface MediaRef {
  hash: string
  size: number
  width?: number
  height?: number
}

export interface StoredMedia extends MediaRef {
  mediaType: string
}

export type MediaUsage = (signal: AbortSignal) => Promise<(hash: string) => boolean>

export interface Media {
  put(bytes: Uint8Array, mediaType: string): StoredMedia
  putAsync?(bytes: Uint8Array, mediaType: string): Promise<StoredMedia>
  dataAsync?(media: StoredMedia): Promise<string | undefined>
  putFile(path: string, mediaType: string): Promise<StoredMedia>
  path(media: StoredMedia): string
  data(media: StoredMedia): string | undefined
  sign?(hash: string, name?: string): string
  verify?(urlPath: string): { hash: string; name: string } | undefined
  serve?(hash: string, request: Request): Response | undefined
  exclude(media: MediaRef): void
  include(media: MediaRef): void
  inUse(hashes: MediaUsage): Dispose
}

export const media = service<Media>('media')

export const mediaPath = '/media/'

const stored = schema(z => z.object({ hash: z.string(), mediaType: z.string(), name: z.string().optional() }))
const file = schema(z => z.object({ src: z.string() }))

export type SignItem = z.infer<ReturnType<typeof stored>> | z.infer<ReturnType<typeof file>>

export type Signed = { url: string; expires: number; media?: StoredMedia } | { error: string }

export const mediaSign = request('media.sign', {
  input: z => z.object({ session: z.string().optional(), items: z.array(z.union([stored(z), file(z)])) }),
  output: type<Signed[]>(),
})
