import { derive, registerInScope, type ReadableSignal, useComputed, useSignal } from '@sand/reactive'
import { DomBridge, Icon, type LucideIconNode, mountReact, SandThemeProvider, type SandThemeMode, useSandTheme } from '@sand/ui'
import type { Kit } from '@sand/ui-kit/contract'
import type { Route, Shell, Subject } from '@sand/ui-shell/contract'
import { BookOpen, Brain, FileDiff, ListChecks, Monitor, Smartphone, Users } from 'lucide'
import { type ReactNode, useCallback, useEffect, useMemo, useRef } from 'react'
import type { PanelContent, PanelTab } from './contract'

export interface PanelParts {
  kit: Kit
  shell: Shell
  themeMode: ReadableSignal<SandThemeMode>
  shownTabs(subject: Subject): PanelTab[]
  activeOf(subject: Subject): PanelTab | undefined
  pick(tabId: string): void
}

const FLEX_STYLE_ID = 'sand-panel-react-flex'

function ensureFlexStyle() {
  if (typeof document === 'undefined' || document.getElementById(FLEX_STYLE_ID)) return
  const style = document.createElement('style')
  style.id = FLEX_STYLE_ID
  style.textContent =
    '[data-sand-panel-root] [data-sand-theme]{display:flex;flex-direction:column;flex:1;min-height:0;min-width:0;width:100%;height:100%}[data-sand-panel-head] [data-sand-theme]{display:flex;align-items:center;flex:1;min-width:0;width:100%}'
  document.head.appendChild(style)
}

const ICON_MAP: Record<string, LucideIconNode> = {
  'list-checks': ListChecks,
  'file-diff': FileDiff,
  users: Users,
  brain: Brain,
  book: BookOpen,
  smartphone: Smartphone,
  phone: Smartphone,
  monitor: Monitor,
  screen: Monitor,
}

export function isDomNode(value: unknown): value is Node {
  return typeof Node !== 'undefined' && value instanceof Node
}

export function LegacyDomView({ node }: { node: Node }) {
  const mount = useCallback(
    (container: HTMLDivElement) => {
      container.replaceChildren(node)
      return () => {
        if (node.parentNode === container) container.removeChild(node)
      }
    },
    [node],
  )
  return <DomBridge mount={mount} style={{ display: 'flex', flexDirection: 'column', minHeight: 0, minWidth: 0, flex: 1 }} />
}

export function renderPanelContent(content: PanelContent): ReactNode {
  if (content === null || content === undefined || typeof content === 'boolean') return null
  if (isDomNode(content)) return <LegacyDomView node={content} />
  return content as ReactNode
}

function TabIcon({ kit, name }: { kit: Kit; name: string }) {
  const lucideNode = ICON_MAP[name]
  if (lucideNode) return <Icon node={lucideNode} size={16} />
  const mount = useCallback(
    (container: HTMLDivElement) => {
      const el = kit.icon(name)
      container.replaceChildren(el)
      return () => container.replaceChildren()
    },
    [kit, name],
  )
  return <DomBridge mount={mount} style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }} />
}

const subjectKey = (subject: Subject | undefined) => (subject ? [subject.session, subject.device, subject.cwd ?? ''].join('|') : '')

export function PanelHead({ parts, route }: { parts: PanelParts; route: () => Route }) {
  const mode = useSignal(parts.themeMode)
  return (
    <SandThemeProvider mode={mode}>
      <PanelHeadInner parts={parts} route={route} />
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

function PanelHeadInner({ parts, route }: { parts: PanelParts; route: () => Route }) {
  const { tokens } = useSandTheme()
  const subject = useDerived(() => parts.shell.subjectOf(route()))
  const phone = useComputed(() => parts.shell.state() === 'phone')
  const shown = useDerived(() => {
    const s = parts.shell.subjectOf(route())
    return s ? parts.shownTabs(s) : []
  })
  const active = useDerived(() => {
    const s = parts.shell.subjectOf(route())
    return s ? parts.activeOf(s) : undefined
  })

  if (!subject) return null

  const stableSubject = () => parts.shell.subjectOf(route()) ?? subject
  const custom = active?.head?.(stableSubject)
  if (custom !== undefined && custom !== null) {
    return <div style={{ display: 'flex', minWidth: 0, flex: 1, alignItems: 'center' }}>{renderPanelContent(custom)}</div>
  }

  if (shown.length === 1) {
    return (
      <span
        style={{
          fontSize: 13,
          fontWeight: 600,
          color: tokens.color,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {shown[0]?.label ?? ''}
      </span>
    )
  }

  return (
    <div
      role="tablist"
      aria-label="Panel tabs"
      style={{
        display: 'flex',
        minWidth: 0,
        flex: 1,
        alignItems: 'center',
        gap: 4,
        overflowX: 'auto',
        scrollbarWidth: 'none',
      }}
    >
      {shown.map(tab => {
        const isActive = active?.id === tab.id
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            title={tab.label}
            aria-label={tab.label}
            aria-selected={isActive}
            onClick={() => parts.pick(tab.id)}
            style={{
              display: 'inline-flex',
              flexShrink: 0,
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              height: phone ? 40 : 32,
              width: phone ? undefined : 32,
              padding: phone ? '0 12px' : 0,
              borderRadius: 9999,
              border: 'none',
              backgroundColor: isActive ? tokens.backgroundHover : 'transparent',
              color: isActive ? tokens.color : tokens.colorMuted,
              fontSize: 13,
              fontWeight: isActive ? 600 : 500,
              fontFamily: 'inherit',
              cursor: 'pointer',
            }}
          >
            <TabIcon kit={parts.kit} name={tab.icon} />
            {phone ? <span style={{ whiteSpace: 'nowrap' }}>{tab.label}</span> : null}
          </button>
        )
      })}
    </div>
  )
}

export function PanelBody({ parts, route }: { parts: PanelParts; route: () => Route }) {
  const mode = useSignal(parts.themeMode)
  return (
    <SandThemeProvider mode={mode}>
      <PanelBodyInner parts={parts} route={route} />
    </SandThemeProvider>
  )
}

function PanelBodyInner({ parts, route }: { parts: PanelParts; route: () => Route }) {
  const subject = useDerived(() => parts.shell.subjectOf(route()))
  const active = useDerived(() => {
    const s = parts.shell.subjectOf(route())
    return s ? parts.activeOf(s) : undefined
  })

  if (!subject || !active) return null

  const key = `${subjectKey(subject)}::${active.id}`
  const stableSubject = () => parts.shell.subjectOf(route()) ?? subject

  return (
    <div
      key={key}
      style={{
        minHeight: 0,
        minWidth: 0,
        flex: 1,
        overflowY: 'auto',
      }}
    >
      {renderPanelContent(active.render(stableSubject))}
    </div>
  )
}

export const mountPanelHead = (parts: PanelParts, route: () => Route): HTMLElement => {
  ensureFlexStyle()
  const host = document.createElement('div')
  host.setAttribute('data-sand-panel-head', '')
  host.style.cssText = 'display:flex;min-width:0;flex:1;align-items:center'
  const unmount = mountReact(<PanelHead parts={parts} route={route} />, host, { withProvider: false })
  registerInScope(unmount)
  return host
}

export const mountPanelBody = (parts: PanelParts, route: () => Route): HTMLElement => {
  ensureFlexStyle()
  const host = document.createElement('div')
  host.setAttribute('data-sand-panel-root', '')
  host.style.cssText = 'display:flex;min-height:0;min-width:0;flex:1;flex-direction:column;width:100%;height:100%'
  const unmount = mountReact(<PanelBody parts={parts} route={route} />, host, { withProvider: false })
  registerInScope(unmount)
  return host
}
