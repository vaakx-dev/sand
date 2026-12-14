import { DomNode } from '@sand/ui'
import type { IconName, Kit } from '@sand/ui-kit/contract'
import { bytes, plural } from '@sand/util'
import type { Shared } from '@sand/web/contract'
import { useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import { firstLine, linkOf } from '../link'

const kindOf = (file: File) => {
  if (file.type.startsWith('image/')) return 'Image'
  const extension = file.name.includes('.') ? file.name.split('.').at(-1) : undefined
  return extension?.toUpperCase() || 'File'
}

function Card({ lead, title, meta }: { lead: ReactNode; title: string; meta: string }) {
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-lg bg-neutral-800 p-2">
      {lead}
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="min-w-0 truncate text-sm font-medium text-neutral-200">{title}</span>
        <span className="min-w-0 truncate text-xs text-neutral-500">{meta}</span>
      </div>
    </div>
  )
}

function Tile({ kit, name }: { kit: Kit; name: IconName }) {
  const icon = useMemo(() => kit.icon(name), [kit, name])
  return <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-md bg-neutral-700 text-neutral-400"><DomNode node={icon} /></span>
}

function Thumbnail({ file }: { file: File }) {
  const image = useRef<HTMLImageElement>(null)
  useLayoutEffect(() => {
    const address = URL.createObjectURL(file)
    image.current!.src = address
    return () => URL.revokeObjectURL(address)
  }, [file])
  return <img ref={image} alt="" width={48} height={48} className="h-12 w-12 shrink-0 rounded-md object-cover" />
}

const filesMeta = (files: File[]) => {
  const [only] = files
  if (only && files.length === 1) return `${kindOf(only)} · ${bytes(only.size)}`
  return `${plural(files.length, 'file')} · ${bytes(files.reduce((total, file) => total + file.size, 0))}`
}

export function Previews({ kit, shared: { text, files } }: { kit: Kit; shared: Shared }) {
  const [first] = files
  const link = linkOf(text)
  return (
    <>
      {first && <Card lead={first.type.startsWith('image/') ? <Thumbnail file={first} /> : <Tile kit={kit} name="file" />} title={first.name} meta={filesMeta(files)} />}
      {text.trim() && <Card lead={<Tile kit={kit} name={link ? 'link' : 'file-text'} />} title={link?.title ?? firstLine(text)} meta={link?.address ?? 'Text'} />}
    </>
  )
}
