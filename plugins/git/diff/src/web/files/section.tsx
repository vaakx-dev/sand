import { type Sig, useSignal } from '@sand/reactive'
import { Button, EmptyState, useSandTheme } from '@sand/ui'
import { useEffect, useRef } from 'react'
import type { DiffSectionFile, DiffSectionOptions, DiffView, PatchState } from '../../contract'
import { scrollParent } from './scroll'

const PRELOAD = '800px 0px'

function SectionBody<F extends DiffSectionFile>({
  file,
  state,
  options,
}: {
  file: Sig<F>
  state: Sig<PatchState>
  options: DiffSectionOptions<F>
}) {
  const { tokens } = useSandTheme()
  const currentFile = useSignal(file)
  const now = useSignal(state)

  if (currentFile.binary) return <EmptyState title="Binary file" style={{ padding: 16 }} />
  if (now.kind === 'ready') return <>{options.body(now.patch)}</>
  if (now.kind === 'error') {
    return (
      <EmptyState
        title={`Couldn't load this diff: ${now.message}`}
        action={
          <Button size="sm" onClick={() => options.patches.retry(currentFile.path)}>
            Retry
          </Button>
        }
        style={{ padding: 16 }}
      />
    )
  }
  return (
    <div style={{ padding: 16, fontSize: 12, color: tokens.colorMuted }}>
      Loading diff…
    </div>
  )
}

export function DiffSectionView<F extends DiffSectionFile>({
  head,
  file,
  options,
}: {
  head: DiffView['head']
  file: Sig<F>
  options: DiffSectionOptions<F>
}) {
  const { tokens } = useSandTheme()
  const { patches, open } = options
  const path = file.get().path
  const state = patches.state(file.get())
  const isOpen = useSignal(open)
  const nearRef = useRef(false)
  const rootRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    patches.seen(path, nearRef.current && isOpen)
  }, [patches, path, isOpen])

  useEffect(() => {
    const element = rootRef.current
    if (!element || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      entries => {
        nearRef.current = entries.some(entry => entry.isIntersecting)
        patches.seen(path, nearRef.current && open.get())
      },
      { root: scrollParent(element), rootMargin: PRELOAD },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [patches, path, open])

  return (
    <div ref={rootRef} style={{ borderBottom: `1px solid ${tokens.borderColor}` }}>
      {head(() => file.get(), { open, tags: options.tags, actions: options.actions })}
      {isOpen ? <SectionBody file={file} state={state} options={options} /> : null}
    </div>
  )
}
