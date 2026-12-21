import type { ImageBlock } from '@sand/chats/contract'
import { imageViewer } from '@sand/images/contract'
import type { MarkdownImage } from '@sand/markdown/contract'
import { mediaView, type ImageSource, type MediaSource, type MediaView } from '@sand/media/web/contract'
import { deferredExtensions } from '@sand/web/contract'
import { Watch } from '@sand/web-client/web/contract'
import { sig } from '@sand/reactive'
import type { TranscriptContext } from './context'
import type { ImageOptions, MediaImage, MediaVideo } from './contract'

const replyHeight = 320
const RESERVED_IMAGE_BOX = 'chat-image-box block max-w-full'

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
    return <Watch source={view}>{found => (found ? found.image(source, thread, { ...options, open }) : unshown(name))}</Watch>
  }

  const image: MediaImage = (block, thread, options = {}) => show({ block }, thread, block.name, options)

  const video: MediaVideo = (block, thread, options = {}) => {
    if (!block.mediaId) return unshown(block.name)
    const source = { hash: block.mediaId, mediaType: block.mediaType ?? 'video/mp4', name: block.name }
    return <Watch source={view}>{found => (found ? found.video(source, thread, options) : unshown(block.name))}</Watch>
  }

  const replyImage =
    (thread: string): MarkdownImage =>
    (src, alt) =>
      <div className={RESERVED_IMAGE_BOX}>{show({ src }, thread, alt || src, { alt, class: 'block max-w-full rounded-md', maxHeight: replyHeight })}</div>

  const download = async (source: MediaSource, thread: string) => {
    const media = view.get()
    if (!media) throw new Error('Downloads unavailable')
    await media.download(source, thread)
  }

  return { image, video, replyImage, download }
}

export type Images = ReturnType<typeof chatImages>
