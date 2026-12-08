import { IMAGE_HEADER_BYTES, imageDimensions } from '@sand/util'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { copyFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { MediaRef, StoredMedia } from '../contract'
import { extensionOf, isText, storedExtensions } from './types'

export const isHash = (value: string) => /^[a-f0-9]{64}$/.test(value)

const EXCLUDED = 'excluded'

const hashOf = (bytes: Uint8Array) => new Bun.CryptoHasher('sha256').update(bytes).digest('hex')

const hashFile = async (sourcePath: string) => {
  const hasher = new Bun.CryptoHasher('sha256')
  let size = 0
  for await (const chunk of Bun.file(sourcePath).stream()) {
    hasher.update(chunk)
    size += chunk.byteLength
  }
  return { hash: hasher.digest('hex'), size }
}

const measure = (bytes: Uint8Array, mediaType: string) => (mediaType.startsWith('image/') ? imageDimensions(bytes) : undefined)

const measureFile = async (sourcePath: string, mediaType: string) => {
  if (!mediaType.startsWith('image/')) return undefined
  return imageDimensions(await Bun.file(sourcePath).slice(0, IMAGE_HEADER_BYTES).bytes())
}

const touch = (path: string) => {
  const now = new Date()
  utimesSync(path, now, now)
}

const write = (path: string, bytes: Uint8Array) => {
  const temp = `${path}.${Bun.randomUUIDv7()}.tmp`
  writeFileSync(temp, bytes)
  try {
    renameSync(temp, path)
  } catch (error) {
    rmSync(temp, { force: true })
    if (!existsSync(path)) throw error
  }
}

const copyAtomic = async (sourcePath: string, target: string) => {
  const temp = `${target}.${Bun.randomUUIDv7()}.tmp`
  try {
    await copyFile(sourcePath, temp)
    await rename(temp, target)
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined)
    if (!existsSync(target)) throw error
  }
}

export interface Located {
  path: string
  extension: string
}

export const createStore = (folder: string) => {
  mkdirSync(folder, { recursive: true })
  const path = (media: StoredMedia) => join(folder, `${media.hash}.${extensionOf(media.mediaType)}`)

  const put = (bytes: Uint8Array, mediaType: string): StoredMedia => {
    const media: StoredMedia = { hash: hashOf(bytes), size: bytes.length, mediaType, ...measure(bytes, mediaType) }
    const target = path(media)
    if (existsSync(target)) touch(target)
    else write(target, bytes)
    return media
  }

  const putFile = async (sourcePath: string, mediaType: string): Promise<StoredMedia> => {
    const [{ hash, size }, dimensions] = await Promise.all([hashFile(sourcePath), measureFile(sourcePath, mediaType)])
    const media: StoredMedia = { hash, size, mediaType, ...dimensions }
    const target = path(media)
    if (existsSync(target)) touch(target)
    else await copyAtomic(sourcePath, target)
    return media
  }

  const excludedMark = ({ hash }: MediaRef) => join(folder, `${hash}.${EXCLUDED}`)

  const exclude = (media: MediaRef) => {
    if (isHash(media.hash)) writeFileSync(excludedMark(media), '')
  }

  const include = (media: MediaRef) => rmSync(excludedMark(media), { force: true })

  const data = (media: StoredMedia) => {
    const target = path(media)
    if (!isHash(media.hash) || !existsSync(target) || existsSync(excludedMark(media))) return undefined
    const bytes = readFileSync(target)
    return isText(media.mediaType) ? bytes.toString('utf8') : bytes.toString('base64')
  }

  const locate = (hash: string): Located | undefined => {
    if (!isHash(hash)) return undefined
    for (const extension of storedExtensions) {
      const found = join(folder, `${hash}.${extension}`)
      if (existsSync(found)) return { path: found, extension }
    }
    return undefined
  }

  return { folder, path, put, putFile, data, exclude, include, locate }
}

export type Store = ReturnType<typeof createStore>
