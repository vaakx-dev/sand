import { derive, registerInScope, type ReadableSignal, useComputed, useSignal } from '@sand/reactive'
import { DomBridge, EmptyState, Icon, IconButton, mountReact, SandThemeProvider, type SandThemeMode, useSandTheme } from '@sand/ui'
import type { Shell } from '@sand/ui-shell/contract'
import { bytes, errorMessage, tildeHome } from '@sand/util'
import { Maximize2 } from 'lucide'
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FileContent, FoundFile, OpenFile } from '../contract'
import type { Formats } from './formats'
import { type OfferCtx, UnshownFile } from './offer'
import type { OpenFiles } from './state'

export interface ViewParts {
  ctx: OfferCtx
  shell: Shell
  themeMode: ReadableSignal<SandThemeMode>
  formats: Formats
  files: OpenFiles
  opened(thread: string, file: FoundFile): OpenFile
}

export interface Where {
  thread(): string
  cwd(): string | undefined
}

type RenderedState = { kind: 'loading' } | { kind: 'ready'; content: FileContent } | { kind: 'failed'; error: string }

const folderOf = (path: string) => path.replace(/[\\/][^\\/]*$/, '')

const comparable = (path: string) => path.replaceAll('\\', '/').toLowerCase()

const placeOf = (path: string, cwd: string | undefined) => {
  const folder = folderOf(path)
  if (!cwd || !`${comparable(folder)}/`.startsWith(`${comparable(cwd)}/`)) return tildeHome(folder)
  return folder.slice(cwd.length + 1) || (cwd.split(/[\\/]/).pop() ?? cwd)
}

function isDomNode(value: unknown): value is Node {
  return typeof Node !== 'undefined' && value instanceof Node
}

function LegacyFileNode({ node }: { node: Node }) {
  const mount = useCallback(
    (container: HTMLDivElement) => {
      container.replaceChildren(node)
      return () => {
        if (node.parentNode === container) container.removeChild(node)
      }
    },
    [node],
  )
  return <DomBridge mount={mount} style={{ display: 'flex', minHeight: 0, minWidth: 0, flex: 1, flexDirection: 'column' }} />
}

export function renderFileContent(content: FileContent): ReactNode {
  if (content === null || content === undefined || typeof content === 'boolean') return null
  if (isDomNode(content)) return <LegacyFileNode node={content} />
  return content as ReactNode
}

export function RenderedFile({ ctx, formats, file }: { ctx: OfferCtx; formats: Formats; file: OpenFile }) {
  const { tokens } = useSandTheme()
  const format = useComputed(() => formats.formatOf(file))
  const [state, setState] = useState<RenderedState>({ kind: 'loading' })

  useEffect(() => {
    if (!format) return
    let active = true
    setState({ kind: 'loading' })
    format.render(file).then(
      content => {
        if (active) setState({ kind: 'ready', content })
      },
      (error: unknown) => {
        if (active) setState({ kind: 'failed', error: `Couldn't read ${file.name}: ${errorMessage(error)}` })
      },
    )
    return () => {
      active = false
    }
  }, [format, file])

  if (!format) return <UnshownFile ctx={ctx} file={file} />
  if (state.kind === 'ready') {
    return <div style={{ display: 'flex', minHeight: 0, minWidth: 0, flex: 1, flexDirection: 'column' }}>{renderFileContent(state.content)}</div>
  }
  if (state.kind === 'failed') {
    return <EmptyState title={state.error} />
  }
  return <div style={{ padding: 16, fontSize: 12, color: tokens.colorMuted }}>Loading…</div>
}

function FullScreenBody({ parts, file }: { parts: ViewParts; file: OpenFile }) {
  const mode = useSignal(parts.themeMode)
  return (
    <SandThemeProvider mode={mode}>
      <div style={{ display: 'flex', minHeight: 0, flex: 1, flexDirection: 'column', overflow: 'auto' }}>
        <RenderedFile ctx={parts.ctx} formats={parts.formats} file={file} />
      </div>
    </SandThemeProvider>
  )
}

function openFullScreen(parts: ViewParts, thread: string, file: FoundFile) {
  parts.shell.sheet({
    label: `Full screen ${file.name}`,
    title: () => file.name,
    look: 'viewer',
    body: () => {
      const host = document.createElement('div')
      host.style.cssText = 'display:flex;min-height:0;flex:1;flex-direction:column;overflow:auto'
      const unmount = mountReact(<FullScreenBody parts={parts} file={parts.opened(thread, file)} />, host, { withProvider: false })
      registerInScope(unmount)
      return host
    },
  })
}

function useDerived<T>(fn: () => T): T {
  const fnRef = useRef(fn)
  fnRef.current = fn
  const derived = useMemo(() => derive(() => fnRef.current()), [])
  useEffect(() => () => derived.dispose(), [derived])
  return useSignal(derived)
}

export function FileTabView({ parts, where }: { parts: ViewParts; where: Where }) {
  const { tokens } = useSandTheme()
  const thread = useComputed(() => where.thread())
  const cwd = useComputed(() => where.cwd())
  const shown = useDerived(() => parts.files.of(where.thread()))

  if (!shown) return null
  if (shown.kind === 'finding') {
    return <div style={{ padding: 16, fontSize: 12, color: tokens.colorMuted }}>Finding {shown.mention}…</div>
  }
  if (shown.kind === 'missing') {
    return <EmptyState title={`Couldn't find ${shown.mention} in this thread's folders.`} />
  }
  if (shown.kind === 'failed') {
    return <EmptyState title={shown.error} />
  }

  const file = shown.file
  const openFile = parts.opened(thread, file)
  const bodyKey = `${file.path}|${file.modified}`

  return (
    <div style={{ display: 'flex', minHeight: '100%', flexDirection: 'column' }}>
      <div
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 10,
          display: 'flex',
          height: 48,
          flexShrink: 0,
          alignItems: 'center',
          gap: 8,
          borderBottom: `1px solid ${tokens.borderColor}`,
          backgroundColor: tokens.background,
          padding: '0 8px 0 16px',
        }}
      >
        <div
          title={tildeHome(file.path)}
          style={{ display: 'flex', minWidth: 0, flex: 1, flexDirection: 'column' }}
        >
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 13, color: tokens.color }}>
            {file.name}
          </span>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 11, color: tokens.colorMuted }}>
            {placeOf(file.path, cwd)} · {bytes(file.size)}
          </span>
        </div>
        <IconButton
          size="md"
          label="Full screen"
          title="Full screen"
          icon={<Icon node={Maximize2} size={15} />}
          onClick={() => openFullScreen(parts, thread, file)}
        />
      </div>
      <RenderedFile key={bodyKey} ctx={parts.ctx} formats={parts.formats} file={openFile} />
    </div>
  )
}
