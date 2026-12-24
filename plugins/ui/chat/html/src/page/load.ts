import type { Media } from '@sand/media/contract'
import { bytes } from '@sand/util'
import { stat } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { LoadedPage } from '../contract'
import { inlineAssets } from './assets'
import { bootstrap } from './bootstrap'
import { dataUrl, inlineImages } from './images'
import { maxPageBytes } from './limits'
import { ingestDirectFile, mediaKindOf, resolveLocalFile, rewriteLocalMedia } from './media'
import { pageStart } from './protocol'
import { rejectViewportUnits } from './viewport'

const DOCTYPE = /^\s*<!doctype[^>]*>/i

function imagePage(url: string): string {
  return `<img src="${url}" alt="" style="display:block;max-width:100%;height:auto">`
}

function videoPage(url: string): string {
  return `<video src="${url}" controls playsinline preload="metadata" style="display:block;max-width:100%;height:auto"></video>`
}

function audioPage(url: string): string {
  return `<audio src="${url}" controls preload="metadata" style="display:block;width:100%"></audio>`
}

async function prepare(html: string, base: string, media?: Media): Promise<LoadedPage> {
  rejectViewportUnits(html)
  const rewritten = media ? await rewriteLocalMedia(html, base, media) : { html, mediaHashes: [] }
  const images = await inlineImages(rewritten.html, base)
  const assets = await inlineAssets(images.html, base)
  const inlined = assets.html
  const missing = [...images.missing, ...assets.missing]
  const size = Buffer.byteLength(inlined, 'utf8')
  if (size > maxPageBytes) throw new Error(`With its images, stylesheets and scripts inlined the page is ${bytes(size)}. The limit is ${bytes(maxPageBytes)}; use smaller files.`)
  return {
    html: `${pageStart}${await bootstrap()}${inlined.replace(DOCTYPE, '')}`,
    missing,
    ...(rewritten.mediaHashes.length && { mediaHashes: rewritten.mediaHashes }),
  }
}

async function load(path: string, cwd: string, media?: Media): Promise<LoadedPage> {
  const full = resolveLocalFile(path, cwd)
  const info = await stat(full).catch(() => undefined)
  if (!info?.isFile()) throw new Error(`There is no file at ${full}. Write the page there first, or pass its HTML as html.`)
  if (media && mediaKindOf(full)) {
    const ingested = await ingestDirectFile(path, cwd, media)
    const markup = ingested.kind === 'video' ? videoPage(ingested.url) : audioPage(ingested.url)
    return prepare(markup, dirname(full), media)
  }
  const file = Bun.file(full)
  if (file.size > maxPageBytes) throw new Error(`${full} is larger than ${bytes(maxPageBytes)}.`)
  if (file.type.startsWith('image/')) return prepare(imagePage(await dataUrl(full)), dirname(full), media)
  return prepare(await file.text(), dirname(full), media)
}

export { load, prepare }
