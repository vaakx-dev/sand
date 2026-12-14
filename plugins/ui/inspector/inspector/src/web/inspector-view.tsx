import type { ContextTone, ContextUsage } from '@sand/compaction/contract'
import { collectScope, derive, disposeAll, registerInScope, type ReadableSignal, useSignal } from '@sand/reactive'
import { Button, DomBridge, Icon, IconButton, mountReact, Popover, SandThemeProvider, type SandThemeMode, useSandTheme } from '@sand/ui'
import type { Route, Shell, Subject } from '@sand/ui-shell/contract'
import { type ThreadModel, type ThreadUsage, tokensOf, usageCost } from '@sand/usage/contract'
import { tildeHome, tokens } from '@sand/util'
import { ArrowLeft, Check, ChevronDown, ChevronRight, ExternalLink, Monitor, Pencil } from 'lucide'
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { Editor, InspectorContent, InspectorEditor, InspectorRow } from '../contract'

export interface InspectorParts {
  shell: Shell
  themeMode: ReadableSignal<SandThemeMode>
  shownRows(subject: Subject): InspectorRow[]
  editorFor(subject: Subject | undefined): InspectorEditor | undefined
  isEditing(subject: Subject | undefined): boolean
  runningTotal(subject: Subject | undefined): number
  startEdit(session: string): void
  stopEdit(): void
}

const GROUP_TITLES: Record<string, string> = {
  place: 'Session',
}

const FLEX_STYLE_ID = 'sand-inspector-react-flex'

function ensureFlexStyle() {
  if (typeof document === 'undefined' || document.getElementById(FLEX_STYLE_ID)) return
  const style = document.createElement('style')
  style.id = FLEX_STYLE_ID
  style.textContent =
    '[data-sand-inspector-root] [data-sand-theme]{display:flex;flex-direction:column;flex:1;min-height:0;min-width:0;width:100%}[data-sand-inspector-head] [data-sand-theme]{display:flex;align-items:center;flex:1;min-width:0;width:100%}'
  document.head.appendChild(style)
}

function isDomNode(value: unknown): value is Node {
  return typeof Node !== 'undefined' && value instanceof Node
}

function LegacyNode({ node }: { node: Node }) {
  const mount = useCallback(
    (container: HTMLDivElement) => {
      container.replaceChildren(node)
      return () => {
        if (node.parentNode === container) container.removeChild(node)
      }
    },
    [node],
  )
  return <DomBridge mount={mount} style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }} />
}

function renderContent(content: InspectorContent): ReactNode {
  if (content === null || content === undefined || typeof content === 'boolean') return null
  if (isDomNode(content)) return <LegacyNode node={content} />
  return content as ReactNode
}

function CardFold({
  label,
  value,
  bar,
  children,
}: {
  label: string
  value: ReactNode
  bar?: ReactNode
  children: ReactNode
}) {
  const { tokens: theme } = useSandTheme()
  const [open, setOpen] = useState(false)

  return (
    <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column', gap: 6 }}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(prev => !prev)}
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          width: '100%',
          padding: '6px 8px',
          borderRadius: 6,
          border: 'none',
          background: 'transparent',
          color: theme.color,
          cursor: 'pointer',
          textAlign: 'left',
          fontFamily: 'inherit',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%', fontSize: 12 }}>
          <span style={{ color: theme.colorMuted }}>{label}</span>
          <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'baseline', gap: 4, fontVariantNumeric: 'tabular-nums' }}>{value}</span>
          <span style={{ display: 'inline-flex', color: theme.colorMuted }}>
            <Icon node={open ? ChevronDown : ChevronRight} size={12} />
          </span>
        </div>
        {bar ? <div style={{ width: '100%' }}>{bar}</div> : null}
      </button>
      {open ? children : null}
    </div>
  )
}

export function PcRow({ nameOf, subject }: { nameOf(device: string): string; subject: () => Subject }) {
  const { tokens: theme } = useSandTheme()
  const { current, name } = useDerived(() => {
    const current = subject()
    return { current, name: nameOf(current.device) }
  })
  const folder = tildeHome(current.cwd ?? '')

  return (
    <div
      title={folder}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        minHeight: 32,
        padding: '4px 8px',
        fontSize: 13,
        color: theme.color,
      }}
    >
      <span style={{ display: 'inline-flex', color: theme.colorMuted, flexShrink: 0 }}>
        <Icon node={Monitor} size={14} />
      </span>
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</span>
      {folder ? (
        <span
          style={{
            marginLeft: 'auto',
            maxWidth: '55%',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            fontSize: 12,
            color: theme.colorMuted,
          }}
        >
          {folder}
        </span>
      ) : null}
    </div>
  )
}

export function EditorRow({
  editors,
  current,
  onOpen,
  subject,
}: {
  editors: () => Editor[]
  current: () => Editor | undefined
  onOpen(subject: Subject, editor: Editor): void
  subject: () => Subject
}) {
  const { tokens: theme } = useSandTheme()
  const [open, setOpen] = useState(false)
  const list = useDerived(editors)
  const active = useDerived(current)

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      placement="bottom-start"
      trigger={
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(prev => !prev)}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            width: '100%',
            minHeight: 32,
            padding: '4px 8px',
            borderRadius: 6,
            border: 'none',
            background: 'transparent',
            color: theme.color,
            fontSize: 13,
            fontFamily: 'inherit',
            cursor: 'pointer',
            textAlign: 'left',
          }}
        >
          <span style={{ display: 'inline-flex', color: theme.colorMuted, flexShrink: 0 }}>
            <Icon node={ExternalLink} size={14} />
          </span>
          <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            Open in {active?.label ?? ''}
          </span>
          <span style={{ display: 'inline-flex', color: theme.colorMuted, flexShrink: 0 }}>
            <Icon node={ChevronDown} size={14} />
          </span>
        </button>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 180 }}>
        {list.map(editor => {
          const selected = active?.id === editor.id
          return (
            <button
              key={editor.id}
              type="button"
              onClick={() => {
                setOpen(false)
                onOpen(subject(), editor)
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                width: '100%',
                padding: '6px 8px',
                borderRadius: 6,
                border: 'none',
                backgroundColor: selected ? theme.backgroundHover : 'transparent',
                color: theme.color,
                fontSize: 13,
                fontFamily: 'inherit',
                cursor: 'pointer',
                textAlign: 'left',
              }}
            >
              <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{editor.label}</span>
              {selected ? <Icon node={Check} size={14} /> : null}
            </button>
          )
        })}
      </div>
    </Popover>
  )
}

const emptyUsage: ContextUsage = { used: 0, parts: [] }
const percent = (size: number, whole: number) => `${whole ? (size / whole) * 100 : 0}%`

export function ContextRow({ usageOf, subject }: { usageOf(subject: Subject): ContextUsage | undefined; subject: () => Subject }) {
  const { tokens: theme } = useSandTheme()
  const usage = useDerived(() => usageOf(subject()) ?? emptyUsage)
  const scale = usage.window ?? usage.used
  const freeText = usage.window ? tokens(Math.max(0, usage.window - usage.used)) : 'Unknown'
  const limitText = usage.limit ? `Compacts at ${tokens(usage.limit)}` : 'Compacts when the model says it is full'
  const ofText = usage.window ? ` of ${tokens(usage.window)}` : ''

  const toneColor: Record<ContextTone, string> = {
    violet: theme.violet,
    orange: theme.orange,
    danger: theme.danger,
    info: theme.info,
    accent: theme.color,
    success: theme.success,
  }

  return (
    <CardFold
      label="Context"
      value={
        <>
          <span style={{ fontWeight: 500, color: theme.color }}>{tokens(usage.used)}</span>
          <span style={{ color: theme.colorMuted }}>{ofText}</span>
        </>
      }
      bar={
        <div style={{ position: 'relative', height: 4, width: '100%' }}>
          <div style={{ display: 'flex', height: '100%', width: '100%', gap: 1, overflow: 'hidden', borderRadius: 9999, backgroundColor: theme.backgroundHover }}>
            {usage.parts.map(part => (
              <span
                key={part.name}
                style={{
                  height: '100%',
                  flexShrink: 0,
                  backgroundColor: toneColor[part.tone],
                  width: percent(part.size, scale),
                }}
              />
            ))}
          </div>
          {usage.limit && usage.window ? (
            <span
              title={limitText}
              style={{
                position: 'absolute',
                top: -4,
                height: 12,
                width: 1,
                backgroundColor: theme.colorMuted,
                left: percent(usage.limit, scale),
              }}
            />
          ) : null}
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '0 8px 8px', fontSize: 12, color: theme.colorMuted }}>
        {usage.parts.map(part => (
          <div key={part.name} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ height: 4, width: 8, flexShrink: 0, borderRadius: 9999, backgroundColor: toneColor[part.tone] }} />
            <span>{part.name}</span>
            <span style={{ marginLeft: 'auto', color: theme.colorSubtle, fontVariantNumeric: 'tabular-nums' }}>{tokens(part.size)}</span>
          </div>
        ))}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ height: 4, width: 8, flexShrink: 0, borderRadius: 9999, backgroundColor: theme.backgroundHover }} />
          <span>Free</span>
          <span style={{ marginLeft: 'auto', color: theme.colorSubtle, fontVariantNumeric: 'tabular-nums' }}>{freeText}</span>
        </div>
        <div style={{ fontSize: 11, color: theme.colorSubtle, fontVariantNumeric: 'tabular-nums' }}>{limitText}</div>
      </div>
    </CardFold>
  )
}

const numberFmt = new Intl.NumberFormat('en')
const modelName = ({ label, subagents }: ThreadModel) => (subagents ? `${label}, ${subagents} ${subagents === 1 ? 'subagent' : 'subagents'}` : label)

export function UsageRow({ usageOf, subject }: { usageOf(subject: Subject): ThreadUsage | undefined; subject: () => Subject }) {
  const { tokens: theme } = useSandTheme()
  const usage = useDerived(() => usageOf(subject()))

  if (!usage) return null

  const palette = [theme.info, theme.violet, theme.sky, theme.orange, theme.success, theme.warning]
  const totalCost = usage.models.reduce((sum, model) => sum + model.cost, 0)
  const totalsLine = [
    `${tokens(tokensOf(usage.total.usage))} tokens`,
    usage.total.usage.cacheRead ? `${tokens(usage.total.usage.cacheRead)} from cache` : '',
    `${numberFmt.format(usage.total.turns)} ${usage.total.turns === 1 ? 'turn' : 'turns'}`,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <CardFold
      label="This thread"
      value={<span style={{ fontWeight: 500, color: theme.color }}>{usageCost(usage.total)}</span>}
      bar={
        totalCost > 0 ? (
          <div style={{ display: 'flex', height: 4, width: '100%', overflow: 'hidden', borderRadius: 9999 }}>
            {usage.models.map((model, idx) => (
              <div
                key={model.name}
                style={{
                  height: '100%',
                  width: `${(model.cost / totalCost) * 100}%`,
                  backgroundColor: palette[idx % palette.length],
                }}
              />
            ))}
          </div>
        ) : undefined
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '0 8px 8px', fontSize: 12 }}>
        {usage.models.map((model, idx) => (
          <div key={model.name} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ height: 6, width: 6, borderRadius: 9999, flexShrink: 0, backgroundColor: palette[idx % palette.length] }} />
            <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: theme.colorSecondary }}>
              {modelName(model)}
            </span>
            <span style={{ marginLeft: 'auto', color: theme.colorMuted, fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>
              {usageCost(model)}
            </span>
          </div>
        ))}
        <div style={{ paddingTop: 4, fontSize: 11, color: theme.colorMuted, fontVariantNumeric: 'tabular-nums' }}>{totalsLine}</div>
      </div>
    </CardFold>
  )
}

export function InspectorHead({ parts, route }: { parts: InspectorParts; route: () => Route }) {
  const mode = useSignal(parts.themeMode)
  return (
    <SandThemeProvider mode={mode}>
      <InspectorHeadInner parts={parts} route={route} />
    </SandThemeProvider>
  )
}

function InspectorHeadInner({ parts, route }: { parts: InspectorParts; route: () => Route }) {
  const { tokens: theme } = useSandTheme()
  const { subject, editing, running, canEdit } = useDerived(() => {
    const subject = parts.shell.subjectOf(route())
    return { subject, editing: parts.isEditing(subject), running: parts.runningTotal(subject), canEdit: Boolean(parts.editorFor(subject)) }
  })

  if (editing) {
    return (
      <div style={{ display: 'flex', minWidth: 0, flex: 1, alignItems: 'center', gap: 4 }}>
        <IconButton size="sm" label="Back to Details" title="Back to Details" icon={<Icon node={ArrowLeft} size={14} />} onClick={parts.stopEdit} />
        <span style={{ fontSize: 13, fontWeight: 600, color: theme.color }}>Edit</span>
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', minWidth: 0, flex: 1, alignItems: 'center', gap: 8 }}>
      <span style={{ fontSize: 13, fontWeight: 600, color: theme.color }}>Details</span>
      {running > 0 ? (
        <span
          style={{
            display: 'inline-flex',
            flexShrink: 0,
            alignItems: 'center',
            gap: 6,
            borderRadius: 9999,
            backgroundColor: theme.backgroundHover,
            padding: '4px 8px',
            fontSize: 11,
            lineHeight: 1,
            fontWeight: 500,
            color: theme.colorSecondary,
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          <span style={{ width: 6, height: 6, borderRadius: 9999, backgroundColor: theme.color }} />
          {running} running
        </span>
      ) : null}
      <span style={{ flex: 1 }} />
      {canEdit && subject ? (
        <Button size="sm" variant="default" aria-label="Edit" icon={<Icon node={Pencil} size={12} />} onClick={() => parts.startEdit(subject.session)}>
          Edit
        </Button>
      ) : null}
    </div>
  )
}

export function InspectorBody({ parts, route }: { parts: InspectorParts; route: () => Route }) {
  const mode = useSignal(parts.themeMode)
  return (
    <SandThemeProvider mode={mode}>
      <InspectorBodyInner parts={parts} route={route} />
    </SandThemeProvider>
  )
}

function useDerived<T>(fn: () => T): T {
  const fnRef = useRef(fn)
  fnRef.current = fn
  const derived = useMemo(() => derive(() => fnRef.current()), [])
  useEffect(() => () => derived.dispose(), [derived])
  return useSignal(derived)
}

function InspectorRowSlot({ row, subject }: { row: InspectorRow; subject: () => Subject }) {
  const subjectRef = useRef(subject)
  subjectRef.current = subject
  const stable = useCallback(() => subjectRef.current(), [])
  const rendered = useMemo(() => collectScope(() => row.render(stable)), [row, stable])
  useEffect(() => () => disposeAll(rendered.scope), [rendered])
  return <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column' }}>{renderContent(rendered.value)}</div>
}

function InspectorBodyInner({ parts, route }: { parts: InspectorParts; route: () => Route }) {
  const { tokens: theme } = useSandTheme()
  const { subject, editing } = useDerived(() => {
    const subject = parts.shell.subjectOf(route())
    return { subject, editing: parts.isEditing(subject) }
  })
  const shown = useDerived(() => {
    const current = parts.shell.subjectOf(route())
    return current ? parts.shownRows(current) : []
  })

  if (!subject) return null

  const stableSubject = () => parts.shell.subjectOf(route()) ?? subject

  if (editing) {
    const activeEditor = parts.editorFor(subject)
    if (activeEditor) {
      return <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column' }}>{renderContent(activeEditor.render(stableSubject, parts.stopEdit))}</div>
    }
  }

  const groups = [...new Set(shown.map(row => row.group))].map(group => ({
    group,
    rows: shown.filter(row => row.group === group),
  }))

  return (
    <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column' }}>
      {groups.map((entry, idx) => {
        const title = GROUP_TITLES[entry.group]
        return (
          <div key={entry.group} style={{ display: 'flex', minWidth: 0, flexDirection: 'column' }}>
            {idx > 0 ? <div style={{ height: 1, margin: '8px 0', backgroundColor: theme.borderColor }} /> : null}
            {title ? (
              <div style={{ padding: '4px 8px', fontSize: 11, fontWeight: 600, color: theme.colorMuted }}>{title}</div>
            ) : null}
            <div className="flex min-w-0 flex-col gap-1" style={{ display: 'flex', minWidth: 0, flexDirection: 'column', gap: 4 }}>
              {entry.rows.map(row => (
                <InspectorRowSlot key={row.id} row={row} subject={stableSubject} />
              ))}
            </div>
          </div>
        )
      })}
    </div>
  )
}

const sync = typeof ResizeObserver === 'undefined' ? flushSync : (fn: () => void) => fn()

export const mountInspectorHead = (parts: InspectorParts, route: () => Route, track?: (dispose: () => void) => void): HTMLElement => {
  ensureFlexStyle()
  const host = document.createElement('div')
  host.setAttribute('data-sand-inspector-head', '')
  host.style.cssText = 'display:flex;min-width:0;flex:1;align-items:center'
  let unmount: () => void = () => {}
  sync(() => {
    unmount = mountReact(<InspectorHead parts={parts} route={route} />, host, { withProvider: false })
  })
  registerInScope(unmount)
  track?.(unmount)
  return host
}

export const mountInspectorBody = (parts: InspectorParts, route: () => Route, track?: (dispose: () => void) => void): HTMLElement => {
  ensureFlexStyle()
  const host = document.createElement('div')
  host.setAttribute('data-sand-inspector-root', '')
  host.style.cssText = 'display:flex;min-height:0;min-width:0;flex:1;flex-direction:column;overflow-y:auto;overscroll-behavior:contain'
  let unmount: () => void = () => {}
  sync(() => {
    unmount = mountReact(<InspectorBody parts={parts} route={route} />, host, { withProvider: false })
  })
  registerInScope(unmount)
  track?.(unmount)
  return host
}
