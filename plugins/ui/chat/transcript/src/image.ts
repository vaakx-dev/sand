import type { ImageBlock } from '@sand/chats/contract'
import { imageViewer } from '@sand/images/contract'
import type { MarkdownImage } from '@sand/markdown/contract'
import { mediaView, type ImageSource, type MediaView } from '@sand/media/web/contract'
import { deferredExtensions } from '@sand/web/contract'
import { div, dynamicChild, sig } from '@vaakx-dev/vrui'
import type { TranscriptContext } from './context'
import type { ImageOptions, MediaImage, MediaVideo } from './contract'

const replyHeight = 320
const RESERVED_IMAGE_BOX =
  'block max-w-full [&:not(:has(img))]:flex [&:not(:has(img))]:h-48 [&:not(:has(img))]:w-72 [&:not(:has(img))]:items-center [&:not(:has(img))]:justify-center [&:not(:has(img))]:rounded-md [&:not(:has(img))]:bg-neutral-950/60'

export const chatImages = (ctx: TranscriptContext) => {
  const view = sig<MediaView | undefined>(undefined)
  ctx.watch(mediaView, found => view.set(found))
  const unshown = (name = 'image') => ctx.kit.metaLine(`▣ ${name}`)

  const show = (source: ImageSource, thread: string | undefined, name: string | undefined, options: ImageOptions) => {
    const open = thread
      ? (block: ImageBlock) => {
          const viewer = ctx.get(imageViewer)
          if (viewer) return viewer.open(thread, block)
          void ctx
            .get(deferredExtensions)
            ?.load('chat')
            .then(() => ctx.get(imageViewer)?.open(thread, block))
        }
      : undefined
    return dynamicChild(view, found => (found ? found.image(source, thread, { ...options, open }) : unshown(name)))
  }

  const image: MediaImage = (block, thread, options = {}) => show({ block }, thread, block.name, options)

  const video: MediaVideo = (block, thread, options = {}) => {
    if (!block.mediaId) return unshown(block.name)
    const source = { hash: block.mediaId, mediaType: block.mediaType ?? 'video/mp4', name: block.name }
    return dynamicChild(view, found => (found ? found.video(source, thread, options) : unshown(block.name)))
  }

  const replyImage =
    (thread: string): MarkdownImage =>
    (src, alt) =>
      div({ class: RESERVED_IMAGE_BOX }, show({ src }, thread, alt || src, { alt, class: 'block max-w-full rounded-md', maxHeight: replyHeight }))

  return { image, video, replyImage }
}

export type Images = ReturnType<typeof chatImages>
