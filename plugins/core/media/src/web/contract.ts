import type { ImageBlock } from '@sand/chats/contract'
import { service } from 'drydock'

export type ImageSource = { block: ImageBlock } | { src: string }

export interface MediaSource {
  hash: string
  mediaType: string
  name?: string
}

type ClassValue = string | (string | (() => string | null))[]

export interface ImageProps {
  draggable?: boolean
  style?: { height?: string; willChange?: string; transform?: string | { get(): string } }
  onMount?(node: HTMLImageElement): void | (() => void)
  onDblClick?(event: MouseEvent): void
  onPointerDown?(event: PointerEvent): void
  onPointerMove?(event: PointerEvent): void
  onPointerUp?(event: PointerEvent): void
  onPointerCancel?(event: PointerEvent): void
}

export type VideoProps = Omit<React.VideoHTMLAttributes<HTMLVideoElement>, 'className' | 'src' | 'title' | 'controls' | 'playsInline' | 'preload'>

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
  image(source: ImageSource, thread: string | undefined, options?: ImageOptions): React.ReactNode
  video(source: MediaSource, thread: string | undefined, options?: VideoOptions): React.ReactNode
  download(source: MediaSource, thread: string): Promise<void>
  remember(hash: string, blob: Blob): void
}

export const mediaView = service<MediaView>('mediaView')
