import type { ImageBlock } from '@sand/chats/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { useCallback, useEffect, useEffectEvent, useState, type ReactNode } from 'react'
import { collectScope, disposeAll, onceNearView, useComputed } from '@sand/reactive'
import type { ImageOptions, ImageSource, MediaView, VideoOptions } from './contract'
import type { Link, Signer, SignSource } from './sign'
import { boxStyle, boxWidth, scaledSrc, sizeOf } from './size'

type Shown = { kind: 'signing' } | { kind: 'ready'; link: Link } | { kind: 'failed' }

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

type MediaKit = Pick<Kit, 'loadingState' | 'errorState'>

type Observe = (node: HTMLElement | null) => void | (() => void)

function Placeholder({ kit, source, options, observe }: { kit: MediaKit; source: ImageSource; options: ImageOptions; observe: Observe }) {
  const size = 'block' in source ? sizeOf(source.block) : undefined
  const className = useClasses(options.class)
  return size ? <div ref={observe} className={className} style={boxStyle(size, options.maxHeight)} /> : <div ref={observe}>{kit.loadingState({ flush: true })}</div>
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

interface MediaProps {
  signer: Signer
  source: SignSource
  thread?: string
  waiting(observe: Observe): ReactNode
  failed(retry: () => void): ReactNode
  children(link: Link, broke: () => void): ReactNode
}

function Media({ signer, source, thread, waiting, failed, children }: MediaProps) {
  const [near, setNear] = useState(false)
  const [shown, show] = useState<Shown>({ kind: 'signing' })
  const [attempt, setAttempt] = useState(0)
  const observe = useCallback((node: HTMLElement | null) => {
    if (!node) return
    const { scope } = collectScope(() => onceNearView(node, () => setNear(true)))
    return () => disposeAll(scope)
  }, [])
  const currentSource = useEffectEvent(() => source)
  useEffect(() => {
    if (!near) return
    const item = currentSource()
    if ('src' in item && unsigned.test(item.src)) {
      show({ kind: 'ready', link: { src: item.src, expires: Infinity } })
      return
    }
    const preview = attempt === 0 && signer.preview(item)
    if (preview) {
      show({ kind: 'ready', link: preview.link })
      return preview.release
    }
    let active = true
    void signer.sign(item, thread, attempt > 0).then(
      link => active && show({ kind: 'ready', link }),
      () => active && show({ kind: 'failed' }),
    )
    return () => {
      active = false
    }
  }, [near, thread, signer, attempt])
  const retry = () => {
    show({ kind: 'signing' })
    setAttempt(value => value + 1)
  }
  if (shown.kind === 'failed') return failed(retry)
  if (shown.kind === 'signing') return waiting(observe)
  return children(shown.link, () => (attempt ? show({ kind: 'failed' }) : retry()))
}

export const createImages = (kit: MediaKit, signer: Signer): MediaView => ({
  async download(source, thread) {
    const { src } = await signer.sign({ file: source }, thread)
    const link = document.createElement('a')
    link.href = src
    link.download = source.name ?? 'document'
    link.click()
  },
  remember: (hash, blob) => signer.remember(hash, blob),
  image(source, thread, options = {}) {
    const error = (retry: () => void) => kit.errorState({ text: 'Image unavailable', retry })
    const key = 'src' in source ? source.src : source.block.hash
    return (
      <Media key={key} signer={signer} source={source} thread={thread} failed={error}
        waiting={observe => <Placeholder kit={kit} source={source} options={options} observe={observe} />}>
        {(link, broke) => <Picture source={source} link={link} options={options} broke={broke} />}
      </Media>
    )
  },
  video(source, thread, options = {}) {
    return (
      <Media key={source.hash} signer={signer} source={{ file: source }} thread={thread}
        failed={retry => kit.errorState({ text: 'Video unavailable', retry })}
        waiting={observe => (
          <div ref={observe} className="flex h-40 w-64 items-center justify-center bg-neutral-950">{kit.loadingState({ flush: true })}</div>
        )}
      >
        {(link, broke) => <Video link={link} options={options} broke={broke} />}
      </Media>
    )
  },
})
