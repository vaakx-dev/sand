import { EmptyState, Icon, IconButton, useSandTheme } from '@sand/ui'
import { bytes, errorMessage, plural } from '@sand/util'
import { ArrowLeft, ChevronRight, File as FileIcon, Folder as FolderIcon } from 'lucide'
import { type ReactNode, useEffect, useState } from 'react'
import type { FileContent, FileViewer, OpenFile } from '../../../contract'
import { readArchive, unpackEntry } from './archive'
import type { Entry } from './entry'
import { MAX_ARCHIVE_BYTES } from './limits'
import { openedEntry } from './opened'
import { childrenOf, findEntry, type Folder, itemCount, nameOf, treeOf } from './tree'

interface Parts {
  viewer: FileViewer
  file: OpenFile
}

interface Back {
  label: string
  go(): void
}

type Place = { kind: 'folder'; folder: Folder } | { kind: 'entry'; entry: Entry; folder: Folder }

type Unpacked = { kind: 'loading' } | { kind: 'ready'; content: FileContent } | { kind: 'failed'; error: string }

const SHOWN_ROWS = 500

const resolved = (folder: string, target: string) =>
  (target.split(/[?#]/)[0] ?? '')
    .split('/')
    .reduce<string[]>((parts, part) => {
      if (part === '..') return parts.slice(0, -1)
      if (!part || part === '.') return parts
      return [...parts, part]
    }, target.startsWith('/') || !folder ? [] : folder.split('/'))
    .join('/')

function Bar({ title, meta, back }: { title: string; meta: string; back?: Back }) {
  const { tokens } = useSandTheme()
  return (
    <div
      style={{
        display: 'flex',
        minHeight: 48,
        flexShrink: 0,
        alignItems: 'center',
        gap: 4,
        borderBottom: `1px solid ${tokens.borderColor}`,
        paddingRight: 16,
        paddingLeft: back ? 8 : 16,
      }}
    >
      {back ? <IconButton size="sm" label={back.label} title={back.label} icon={<Icon node={ArrowLeft} size={16} />} onClick={back.go} /> : null}
      <div style={{ display: 'flex', minWidth: 0, flex: 1, flexDirection: 'column' }}>
        <span style={{ fontSize: 13, fontWeight: 500, color: tokens.color, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{title}</span>
        <span style={{ fontSize: 12, color: tokens.colorMuted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{meta}</span>
      </div>
    </div>
  )
}

function EntryPane({
  parts,
  entry,
  back,
  root,
  folder,
  onPick,
}: {
  parts: Parts
  entry: Entry
  back?: Back
  root?: Folder
  folder: string
  onPick?: (place: Place) => void
}) {
  const { tokens } = useSandTheme()
  const [state, setState] = useState<Unpacked>({ kind: 'loading' })

  useEffect(() => {
    let active = true
    setState({ kind: 'loading' })
    const link = (target: string, label: (Node | string)[]) => {
      const found = root && onPick && findEntry(root, resolved(folder, target))
      if (!found) return undefined
      const button = document.createElement('button')
      button.type = 'button'
      button.title = `Open ${found.entry.path}`
      button.style.cssText = 'display:inline;cursor:pointer;border:none;background:transparent;padding:0;color:inherit;text-decoration:underline;font:inherit'
      button.addEventListener('click', () => onPick({ kind: 'entry', ...found }))
      button.append(...label)
      return button
    }
    unpackEntry(entry).then(
      content => {
        if (!active) return
        setState({ kind: 'ready', content: parts.viewer.render(openedEntry({ archive: parts.file, entry, content, link })) })
      },
      (error: unknown) => {
        if (!active) return
        setState({ kind: 'failed', error: `Couldn't open ${nameOf(entry.path)}: ${errorMessage(error)}` })
      },
    )
    return () => {
      active = false
    }
  }, [parts, entry, root, folder, onPick])

  return (
    <div style={{ display: 'flex', flex: 1, flexDirection: 'column' }}>
      <Bar title={nameOf(entry.path)} meta={`${folder || parts.file.name} · ${bytes(entry.size)}`} back={back} />
      {state.kind === 'ready' ? (
        <>{state.content as ReactNode}</>
      ) : state.kind === 'failed' ? (
        <div style={{ padding: 8 }}>
          <EmptyState title={state.error} />
        </div>
      ) : (
        <div style={{ padding: 16, fontSize: 12, color: tokens.colorMuted }}>Unpacking…</div>
      )}
    </div>
  )
}

function FolderPane({
  parts,
  folder,
  count,
  onPick,
}: {
  parts: Parts
  folder: Folder
  count: number
  onPick: (place: Place) => void
}) {
  const { tokens } = useSandTheme()
  const up = folder.parent
  const back = up ? { label: `Back to ${up.name || parts.file.name}`, go: () => onPick({ kind: 'folder', folder: up }) } : undefined
  const meta = up ? `${plural(itemCount(folder), 'item')} · ${bytes(folder.size)}` : `${plural(count, 'file')} · ${bytes(folder.size)} unpacked`
  const empty = itemCount(folder) === 0
  const { folders, files } = childrenOf(folder)
  const total = folders.length + files.length
  const shownFolders = folders.slice(0, SHOWN_ROWS)
  const shownFiles = files.slice(0, Math.max(0, SHOWN_ROWS - shownFolders.length))
  const hidden = total - SHOWN_ROWS

  return (
    <div style={{ display: 'flex', flex: 1, flexDirection: 'column' }}>
      {back ? <Bar title={folder.path} meta={meta} back={back} /> : <div style={{ padding: '12px 16px 0', fontSize: 12, color: tokens.colorMuted }}>{meta}</div>}
      {empty ? (
        <div style={{ padding: '8px 16px' }}>
          <EmptyState title={up ? 'This folder is empty.' : 'This archive is empty.'} />
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', padding: 8 }}>
          {shownFolders.map(child => (
            <button
              key={`d:${child.path}`}
              type="button"
              onClick={() => onPick({ kind: 'folder', folder: child })}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                minHeight: 36,
                padding: '6px 8px',
                border: 'none',
                borderRadius: 6,
                background: 'transparent',
                color: tokens.color,
                cursor: 'pointer',
                textAlign: 'left',
                fontFamily: 'inherit',
                fontSize: 13,
              }}
            >
              <Icon node={FolderIcon} size={15} color={tokens.colorMuted} />
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{child.name}</span>
              <span style={{ fontSize: 12, color: tokens.colorMuted, flexShrink: 0 }}>{plural(itemCount(child), 'item')}</span>
              <Icon node={ChevronRight} size={14} color={tokens.colorSubtle} />
            </button>
          ))}
          {shownFiles.map(({ name, entry }) => (
            <button
              key={`f:${entry.path}`}
              type="button"
              onClick={() => onPick({ kind: 'entry', entry, folder })}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                minHeight: 36,
                padding: '6px 8px',
                border: 'none',
                borderRadius: 6,
                background: 'transparent',
                color: tokens.color,
                cursor: 'pointer',
                textAlign: 'left',
                fontFamily: 'inherit',
                fontSize: 13,
              }}
            >
              <Icon node={FileIcon} size={15} color={tokens.colorMuted} />
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</span>
              <span style={{ fontSize: 12, color: tokens.colorMuted, flexShrink: 0 }}>{bytes(entry.size)}</span>
            </button>
          ))}
          {hidden > 0 ? <div style={{ padding: '8px 8px', fontSize: 12, color: tokens.colorMuted }}>{hidden.toLocaleString('en')} more not shown</div> : null}
        </div>
      )}
    </div>
  )
}

function ArchiveBrowser({ parts, root, count }: { parts: Parts; root: Folder; count: number }) {
  const [place, setPlace] = useState<Place>({ kind: 'folder', folder: root })
  if (place.kind === 'folder') return <FolderPane parts={parts} folder={place.folder} count={count} onPick={setPlace} />
  const back = { label: `Back to ${place.folder.name || parts.file.name}`, go: () => setPlace({ kind: 'folder', folder: place.folder }) }
  return <EntryPane parts={parts} entry={place.entry} back={back} root={root} folder={place.folder.path} onPick={setPlace} />
}

const archiveView = async (parts: Parts) => {
  const { file } = parts
  if (file.size > MAX_ARCHIVE_BYTES) throw new Error(`It's ${bytes(file.size)}; the viewer opens archives up to ${bytes(MAX_ARCHIVE_BYTES)}`)
  const archive = await readArchive({ name: file.name, data: await file.bytes(), modified: file.modified })
  if (archive.kind === 'single') return <EntryPane parts={parts} entry={archive.entry} folder="" />
  return <ArchiveBrowser parts={parts} root={treeOf(archive)} count={archive.entries.length} />
}

export { archiveView }
