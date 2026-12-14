import { EmptyState, Icon, IconButton, useSandTheme } from '@sand/ui'
import { errorMessage } from '@sand/util'
import type { Zip } from '@sand/zip'
import { ChevronLeft, ChevronRight } from 'lucide'
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { OpenFile } from '../../../../contract'
import { Pictures } from '../pictures'
import { opened } from '../source'
import { parseXhtml } from '../xml'
import { type Book, bookOf } from './book'
import { chapterBody, imagePaths } from './chapter'

type Loaded = { kind: 'loading' } | { kind: 'ready'; children: ReactNode[] } | { kind: 'failed'; error: string }

function EpubReaderView({ zip, book }: { zip: Zip; book: Book }) {
  const { tokens } = useSandTheme()
  const [at, setAt] = useState(0)
  const [loaded, setLoaded] = useState<Loaded>({ kind: 'loading' })
  const topRef = useRef<HTMLDivElement | null>(null)
  const pictures = useMemo(() => new Pictures(zip), [zip])
  const chapters = useMemo(() => new Map(book.chapters.map((chapter, index) => [chapter, index])), [book.chapters])

  useEffect(() => () => pictures.revoke(), [pictures])

  const go = useCallback(
    (index: number) => {
      setAt(Math.min(Math.max(index, 0), book.chapters.length - 1))
      topRef.current?.scrollIntoView({ block: 'start' })
    },
    [book.chapters.length],
  )

  useEffect(() => {
    let active = true
    setLoaded({ kind: 'loading' })
    const run = async () => {
      const path = book.chapters[at] ?? ''
      const doc = parseXhtml(await zip.text(path))
      const pics = await pictures.load(imagePaths(doc, path))
      return chapterBody({ path, pictures: pics, chapters, go }, doc)
    }
    run().then(
      children => {
        if (active) setLoaded({ kind: 'ready', children })
      },
      (error: unknown) => {
        if (active) setLoaded({ kind: 'failed', error: `Couldn't read this chapter: ${errorMessage(error)}` })
      },
    )
    return () => {
      active = false
    }
  }, [zip, book.chapters, at, pictures, chapters, go])

  const navBar = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: 8 }}>
      <IconButton
        size="sm"
        label="Previous chapter"
        title="Previous chapter"
        disabled={at === 0}
        icon={<Icon node={ChevronLeft} size={15} />}
        onClick={() => go(at - 1)}
      />
      <span
        style={{
          minWidth: 0,
          flex: 1,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          textAlign: 'center',
          fontSize: 12,
          color: tokens.colorMuted,
        }}
      >
        Chapter {at + 1} of {book.chapters.length}
      </span>
      <IconButton
        size="sm"
        label="Next chapter"
        title="Next chapter"
        disabled={at === book.chapters.length - 1}
        icon={<Icon node={ChevronRight} size={15} />}
        onClick={() => go(at + 1)}
      />
    </div>
  )

  return (
    <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column' }}>
      <div ref={topRef} style={{ scrollMarginTop: 48 }} />
      {book.title || book.author ? (
        <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column', gap: 4, padding: '16px 16px 0' }}>
          {book.title ? <div style={{ fontSize: 16, fontWeight: 600, color: tokens.color }}>{book.title}</div> : null}
          {book.author ? <div style={{ fontSize: 12, color: tokens.colorMuted }}>{book.author}</div> : null}
        </div>
      ) : null}
      {navBar}
      {loaded.kind === 'ready' ? (
        <div style={{ padding: '0 16px', fontSize: 14, lineHeight: 1.6, color: tokens.color }}>{loaded.children}</div>
      ) : loaded.kind === 'failed' ? (
        <EmptyState title={loaded.error} />
      ) : (
        <div style={{ padding: 16, fontSize: 12, color: tokens.colorMuted }}>Loading chapter…</div>
      )}
      {navBar}
    </div>
  )
}

const epubView = async (file: OpenFile) => {
  const zip = await opened(file)
  const book = await bookOf(zip)
  return <EpubReaderView zip={zip} book={book} />
}

export { epubView }
