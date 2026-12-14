import { reactView, slot, menuTarget } from '@sand/web-client/web/contract'
import type { MediaView } from '@sand/media/web/contract'
import type { ContextMenu, Kit, MenuSpec } from '@sand/ui-kit/contract'
import { bytes, isArchiveName, uuid } from '@sand/util'
import { useEffect, useMemo, useState } from 'react'
import { useComputed } from '@sand/reactive'
import { contentName, type HeldItems, type Held, type Upload } from './contract'
import { formatVideoDuration, isVideoFile } from './video'

export interface Tray {
  items: HeldItems
  thread(): string | undefined
  tooLarge(item: Held): string | undefined
  upload(file: File): Upload | undefined
  retry(file: File): void
  remove(item: Held): void
}

export interface ViewParts {
  kit: Kit
  media: MediaView | undefined
  tray: Tray
  connect(host: HTMLElement): void
}

type Look = { kind: 'idle' } | { kind: 'busy'; sent: number } | { kind: 'failed'; error: string; retry: boolean }

const thumbClass = 'h-full w-full object-cover'

const pictures = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'])

const nameOf = (item: Held) => (item instanceof File ? item.name : contentName(item))

const sizeOf = (item: Held) => {
  if (item instanceof File) return item.size
  if (item.type === 'text') return item.text.length
  return item.type === 'context' ? 0 : item.size
}

const isThumb = (media: MediaView | undefined) => (item: Held) =>
  item instanceof File ? pictures.has(item.type) || isVideoFile(item) : item.type === 'image' && Boolean(media)

const isPdf = (item: Held) =>
  item instanceof File ? item.name.toLowerCase().endsWith('.pdf') : item.type === 'document' && item.mediaType === 'application/pdf'

const percent = (sent: number, total: number) => Math.floor((sent / Math.max(1, total)) * 100)

const lookOf = (tray: Tray, item: Held, upload: Upload | undefined): Look => {
  const tooLarge = tray.tooLarge(item)
  if (tooLarge) return { kind: 'failed', error: tooLarge, retry: false }
  if (!upload || upload.phase === 'done') return { kind: 'idle' }
  if (upload.phase === 'failed') return { kind: 'failed', error: `Upload failed: ${upload.error}`, retry: true }
  return { kind: 'busy', sent: upload.sent }
}

const stalls = { offline: 'Waiting for connection', retrying: 'Retrying' } as const

const statusOf = (tray: Tray, item: Held, look: Look) => {
  if (look.kind === 'failed') return look.error
  const phase = item instanceof File ? tray.upload(item)?.phase : undefined
  return phase === 'offline' || phase === 'retrying' ? stalls[phase] : bytes(sizeOf(item))
}

const retryOf = (tray: Tray, item: Held) => () => {
  if (item instanceof File) tray.retry(item)
}

const attachmentMenu = ({ copyText }: Kit, tray: Tray, item: Held, look: Look): MenuSpec => {
  const retry: MenuSpec['actions'] =
    look.kind === 'failed' && look.retry ? [{ id: 'retry', label: 'Retry upload', icon: 'retry', group: 'retry', run: retryOf(tray, item) }] : []
  return {
    title: nameOf(item),
    subtitle: statusOf(tray, item, look),
    actions: [
      ...retry,
      { id: 'copy-name', label: 'Copy name', icon: 'copy', group: 'copy', tile: true, run: () => copyText(nameOf(item)) },
      { id: 'remove', label: 'Remove', icon: 'x', group: 'remove', danger: true, quick: true, run: () => tray.remove(item) },
    ],
  }
}

function ProgressBar({ item, look }: { item: Held; look: Look }) {
  if (look.kind !== 'busy') return null
  return (
    <span className="absolute inset-x-0 bottom-0 h-1 overflow-hidden bg-neutral-800">
      <span className="block h-full bg-neutral-600 transition-all" style={{ width: percent(look.sent, sizeOf(item)) + '%' }} />
    </span>
  )
}

function LocalPreview({ file, kit }: { file: File; kit: Kit }) {
  const [src, setSrc] = useState<string>()
  const [duration, setDuration] = useState<string>()
  const [broken, setBroken] = useState(false)
  useEffect(() => {
    const url = URL.createObjectURL(file)
    setSrc(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  if (!src) return null
  if (!isVideoFile(file)) return <img className={thumbClass} src={src} alt={file.name} />
  return (
    <span className="relative block h-full w-full bg-neutral-900" data-part="video-preview">
      <video
        className={broken ? 'hidden' : thumbClass}
        src={src + '#t=0.1'}
        muted
        playsInline
        preload="metadata"
        aria-label={file.name}
        onLoadedMetadata={({ currentTarget }) => setDuration(formatVideoDuration(currentTarget.duration))}
        onError={() => setBroken(true)}
      />
      {broken ? (
        <span className="absolute inset-0 flex items-center justify-center bg-neutral-800 text-neutral-400" data-part="video-fallback">
          {slot(kit.icon('video', 'md'))}
        </span>
      ) : (
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center" data-part="video-play">
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-neutral-950/75 pl-px text-neutral-100">
            {slot(kit.icon('play', 12, true))}
          </span>
        </span>
      )}
      {duration && (
        <span
          className="pointer-events-none absolute right-1 bottom-1 rounded bg-neutral-950/80 px-1 py-px text-xs leading-none font-medium text-neutral-100 tabular-nums"
          data-part="video-duration"
        >
          {duration}
        </span>
      )}
    </span>
  )
}

const icons = { failed: 'alert', pdf: 'file-text', archive: 'file-archive', file: 'file' } as const
const coverClass = 'absolute inset-0 flex items-center justify-center bg-neutral-900/60 text-danger-400'

function Attachment({ parts, item, menu }: { parts: ViewParts; item: Held; menu: ContextMenu }) {
  const { kit, tray, media } = parts
  const upload = useComputed(() => (item instanceof File ? tray.upload(item) : undefined))
  const look = lookOf(tray, item, upload)
  const failed = look.kind === 'failed'
  const target = useMemo(
    () => menuTarget(menu.target(() => attachmentMenu(kit, tray, item, lookOf(tray, item, item instanceof File ? tray.upload(item) : undefined)))),
    [menu, kit, tray, item],
  )
  const thumb = isThumb(media)(item)
  const picture = useMemo(
    () =>
      item instanceof File ? (
        <LocalPreview file={item} kit={kit} />
      ) : media && item.type === 'image' ? (
        slot(media.image({ block: item }, tray.thread(), { class: thumbClass, alt: nameOf(item) }))
      ) : null,
    [kit, media, tray, item],
  )
  const close = useMemo(
    () =>
      slot(
        kit.closeButton({
          title: 'Remove',
          size: 'sm',
          ...(thumb ? { class: 'absolute top-1 right-1 bg-neutral-900/60' } : { surface: 'raised' }),
          onClick: () => tray.remove(item),
        }),
      ),
    [kit, tray, item, thumb],
  )
  const progress = <ProgressBar item={item} look={look} />
  if (thumb)
    return (
      <span
        ref={target}
        className="relative block h-16 w-16 shrink-0 overflow-hidden rounded-md ring-1 ring-neutral-700"
        title={nameOf(item) + ' · ' + statusOf(tray, item, look)}
      >
        {picture}
        {failed &&
          (look.retry ? (
            slot(kit.plainButton({ class: coverClass, title: look.error + '. Retry', onClick: retryOf(tray, item) }, kit.icon('retry', 'md')))
          ) : (
            <span className={coverClass}>{slot(kit.icon('alert', 'md'))}</span>
          ))}
        {close}
        {progress}
      </span>
    )
  const kind = failed ? 'failed' : isPdf(item) ? 'pdf' : isArchiveName(nameOf(item)) ? 'archive' : 'file'
  return (
    <div ref={target} className="relative flex min-h-8 items-center gap-2 text-sm text-neutral-100">
      <span className={failed ? 'inline-flex shrink-0 text-danger-400' : 'inline-flex shrink-0 text-neutral-400'}>
        {slot(kit.icon(icons[kind], 'md'))}
      </span>
      <span className="min-w-0 flex-1 truncate">{nameOf(item)}</span>
      <span className={['max-w-1/2 shrink-0 truncate text-xs tabular-nums', failed ? 'text-danger-400' : 'text-neutral-500'].join(' ')}>
        {statusOf(tray, item, look)}
      </span>
      {failed && look.retry && slot(kit.linkButton({ class: 'shrink-0 text-xs', onClick: retryOf(tray, item) }, 'Retry'))}
      {close}
      {progress}
    </div>
  )
}

function ShelfView({ parts }: { parts: ViewParts }) {
  const held = useComputed(() => parts.tray.items.get())
  const menu = useMemo(() => parts.kit.contextMenu(), [parts])
  const layer = useMemo(() => slot(menu.view()), [menu])
  const keys = useMemo(() => new WeakMap<Held, string>(), [])
  const render = (item: Held) => {
    if (!keys.has(item)) keys.set(item, uuid())
    return <Attachment key={keys.get(item)} parts={parts} item={item} menu={menu} />
  }
  const thumbed = isThumb(parts.media)
  const thumbs = held.filter(thumbed)
  const files = held.filter(item => !thumbed(item))
  return (
    <div className="flex flex-col gap-2" hidden={!held.length}>
      {thumbs.length > 0 && <div className="flex flex-wrap gap-2">{thumbs.map(render)}</div>}
      {files.length > 0 && <div className="flex flex-col">{files.map(render)}</div>}
      {layer}
    </div>
  )
}

export const shelfView = (parts: ViewParts) =>
  reactView(<ShelfView parts={parts} />, { when: () => parts.tray.items.get().length > 0, connect: parts.connect })
