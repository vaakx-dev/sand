import { Watch } from '@sand/web-client/web/contract'
import type { ImageBlock } from '@sand/chats/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { useCallback } from 'react'
import { sig, useComputed } from '@sand/reactive'
import type { ImageOptions, ImageSource, MediaView, VideoOptions, MediaSource } from './contract'
import type { Link, Signer, SignSource } from './sign'
import { boxStyle, boxWidth, scaledSrc, sizeOf } from './size'

type Shown = { kind: 'signing' } | { kind: 'ready'; link: Link } | { kind: 'failed' }

const signing: Shown = { kind: 'signing' }

const unsigned = /^(?:https?:\/\/|data:image\/)/i

const nameOf = (source: ImageSource) => ('block' in source ? source.block.name : source.src.split(/[\\/]/).pop())

const blockOf = (source: ImageSource, link: Link): ImageBlock | undefined => {
  if ('block' in source) return source.block
  return link.media && { type: 'image', ...link.media, name: nameOf(source) }
}

function useClasses(value: ImageOptions['class']) {
  return useComputed(() =>
    Array.isArray(value)
      ? value
          .map(part => (typeof part === 'function' ? part() : part))
          .filter(Boolean)
          .join(' ')
      : value,
  )
}

function Placeholder({ kit, source, options }: { kit: Kit; source: ImageSource; options: ImageOptions }) {
  const size = 'block' in source ? sizeOf(source.block) : undefined
  const className = useClasses(options.class)
  return size ? <div className={className} style={boxStyle(size, options.maxHeight)} /> : kit.loadingState({ flush: true })
}

function Picture({ source, link, options, broke }: { source: ImageSource; link: Link; options: ImageOptions; broke: () => void }) {
  const size = sizeOf('block' in source ? source.block : link.media)
  const block = blockOf(source, link)
  const open = options.open && block ? () => options.open?.(block) : undefined
  const { style, draggable, onMount, onDblClick, onPointerDown, onPointerMove, onPointerUp, onPointerCancel } = options.props ?? {}
  const mount = useCallback((node: HTMLImageElement | null) => (node ? onMount?.(node) : undefined), [onMount])
  const transform = useComputed(() => (typeof style?.transform === 'object' ? style.transform.get() : style?.transform))
  const classes = useClasses(options.class)
  return (
    <img
      ref={mount}
      draggable={draggable}
      onDoubleClick={e => onDblClick?.(e.nativeEvent)}
      onPointerDown={e => onPointerDown?.(e.nativeEvent)}
      onPointerMove={e => onPointerMove?.(e.nativeEvent)}
      onPointerUp={e => onPointerUp?.(e.nativeEvent)}
      onPointerCancel={e => onPointerCancel?.(e.nativeEvent)}
      className={[classes, size && 'h-auto', open && 'cursor-zoom-in'].filter(Boolean).join(' ')}
      alt={options.alt ?? nameOf(source) ?? 'image'}
      title={options.title}
      loading="lazy"
      decoding="async"
      width={size?.width}
      height={size?.height}
      style={{ ...style, transform, ...(size && { width: boxWidth(size, options.maxHeight) }) }}
      src={scaledSrc(link.src, size?.height, options.maxHeight)}
      onError={broke}
      onClick={open}
    />
  )
}

function Video({ link, options, broke }: { link: Link; options: VideoOptions; broke: () => void }) {
  return <video {...options.props} className={useClasses(options.class)} src={link.src} controls playsInline preload="metadata" title={options.title} onError={broke} />
}

const signedState = (signer: Signer, source: SignSource, thread: string | undefined, directUrl?: string) => {
  const first = (): Shown => {
    if (directUrl) return { kind: 'ready', link: { src: directUrl, expires: Infinity } }
    const link = signer.cached(source, thread)
    return link ? { kind: 'ready', link } : signing
  }
  const start = first()
  const shown = sig(start)
  let resigned = false

  const sign = (again: boolean) =>
    signer.sign(source, thread, again).then(
      link => shown.set({ kind: 'ready', link }),
      () => shown.set({ kind: 'failed' }),
    )

  const resign = () => {
    shown.set(signing)
    void sign(true)
  }

  const broke = () => {
    if (directUrl || resigned) return shown.set({ kind: 'failed' })
    resigned = true
    resign()
  }

  const retry = () => {
    resigned = false
    if (directUrl) shown.set(first())
    else resign()
  }

  if (start.kind === 'signing') void sign(false)
  return { shown, broke, retry }
}

export const createImages = (kit: Kit, signer: Signer): MediaView => ({
  async download(source, thread) {
    const { src } = await signer.sign({ file: source }, thread)
    const link = document.createElement('a')
    link.href = src
    link.download = source.name ?? 'document'
    link.click()
  },
  remember: (hash, blob) => signer.remember(hash, blob),
  image(source, thread, options = {}) {
    const directUrl = 'src' in source && unsigned.test(source.src) ? source.src : undefined
    const { shown, broke, retry } = signedState(signer, source, thread, directUrl)
    return (
      <Watch source={shown}>
        {state => {
          if (state.kind === 'failed') return kit.errorState({ text: 'Image unavailable', retry })
          if (state.kind === 'signing') return <Placeholder kit={kit} source={source} options={options} />
          return <Picture source={source} link={state.link} options={options} broke={broke} />
        }}
      </Watch>
    )
  },
  video(source: MediaSource, thread, options = {}) {
    const { shown, broke, retry } = signedState(signer, { file: source }, thread)
    return (
      <Watch source={shown}>
        {state => {
          if (state.kind === 'failed') return kit.errorState({ text: 'Video unavailable', retry })
          if (state.kind === 'signing') return <div className="flex h-40 w-64 items-center justify-center bg-neutral-950">{kit.loadingState({ flush: true })}</div>
          return <Video link={state.link} options={options} broke={broke} />
        }}
      </Watch>
    )
  },
})
