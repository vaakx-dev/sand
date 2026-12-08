import type { ImageBlock } from '@sand/chats/contract'
import type { ClassValue, Props, StyleMap } from '@vaakx-dev/vrui'
import { service } from 'drydock'

export type ImageSource = { block: ImageBlock } | { src: string }

export interface VideoSource {
  hash: string
  mediaType: string
  name?: string
}

export type ImageProps = Omit<Props<HTMLImageElement>, 'class' | 'style' | 'src' | 'alt' | 'title' | 'width' | 'height' | 'loading'> & { style?: StyleMap }

export type VideoProps = Omit<Props<HTMLVideoElement>, 'class' | 'style' | 'src' | 'title' | 'controls' | 'playsInline' | 'preload'> & { style?: StyleMap }

export interface ImageOptions {
  class?: ClassValue
  alt?: string
  title?: string
  maxHeight?: number
  open?(block: ImageBlock): void
  props?: ImageProps
}

export interface VideoOptions {
  class?: ClassValue
  title?: string
  props?: VideoProps
}

export interface MediaView {
  image(source: ImageSource, thread: string | undefined, options?: ImageOptions): HTMLElement
  video(source: VideoSource, thread: string | undefined, options?: VideoOptions): HTMLElement
  remember(hash: string, blob: Blob): void
}

export const mediaView = service<MediaView>('mediaView')
