import { derive, registerInScope, type ReadableSignal, useComputed, useSignal } from '@sand/reactive'
import { Button, DomBridge, Icon, IconButton, mountReact, SandThemeProvider, type SandThemeMode, useSandTheme } from '@sand/ui'
import type { Kit } from '@sand/ui-kit/contract'
import type { Route, Shell, Subject } from '@sand/ui-shell/contract'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Copy, Plus, Trash2 } from 'lucide'
import { type MouseEvent as ReactMouseEvent, type ReactNode, useCallback, useEffect, useMemo } from 'react'
import { clipboardText } from './integrations/page'
import type { Modifier } from './keys'
import type { Shelf } from './shelf'
import type { Tab } from './tab'

export interface Parts {
  kit: Kit
  shell: Shell
  themeMode: ReadableSignal<SandThemeMode>
  shelfOf(subject: Subject & { cwd: string }): Shelf
}

const SYMBOLS = ['~', '|', '/', '-']

const FLEX_STYLE_ID = 'sand-terminal-react-flex'

function ensureFlexStyle() {
  if (typeof document === 'undefined' || document.getElementById(FLEX_STYLE_ID)) return
  const style = document.createElement('style')
  style.id = FLEX_STYLE_ID
  style.textContent =
    '[data-sand-term-root] [data-sand-theme]{display:flex;flex-direction:column;flex:1;min-height:0;min-width:0;width:100%;height:100%}[data-sand-term-head] [data-sand-theme]{display:flex;align-items:center;flex:1;min-width:0;width:100%}'
  document.head.appendChild(style)
}

const keepFocus = (event: ReactMouseEvent) => event.preventDefault()

const keyOf = (subject: Subject | undefined) => (subject?.cwd ? [subject.session, subject.device, subject.cwd].join('\u0000') : '')

function useCurrentShelf(parts: Parts, route: () => Route): Shelf | undefined {
  const shelf = useComputed(() => {
    const found = parts.shell.subjectOf(route())
    if (!keyOf(found) || !found?.cwd) return undefined
    return parts.shelfOf({ ...found, cwd: found.cwd })
  })

  useEffect(() => {
    shelf?.show()
  }, [shelf])

  return shelf
}

function KeyRow({ tab }: { tab: Tab }) {
  const { tokens } = useSandTheme()
  const activeModifier = useSignal(tab.modifier)
  const readClipboard = clipboardText()

  const keyBtn = (label: string, content: ReactNode, press: () => void, active = false) => (
    <Button
      key={label}
      size="sm"
      variant={active ? 'primary' : 'default'}
      aria-label={label}
      aria-pressed={active || undefined}
      onMouseDown={keepFocus}
      onClick={() => {
        press()
        tab.focus()
      }}
      style={{
        height: 32,
        minWidth: 32,
        padding: '0 8px',
        borderRadius: 9999,
        flexShrink: 0,
      }}
    >
      {content}
    </Button>
  )

  const hold = (modifier: Modifier, label: string) =>
    keyBtn(
      label,
      label,
      () => tab.modifier.set(tab.modifier.get() === modifier ? undefined : modifier),
      activeModifier === modifier,
    )

  return (
    <div
      style={{
        display: 'flex',
        flexShrink: 0,
        alignItems: 'center',
        gap: 4,
        overflowX: 'auto',
        borderTop: `1px solid ${tokens.borderColor}`,
        backgroundColor: tokens.background,
        padding: '4px 8px',
        scrollbarWidth: 'none',
      }}
    >
      {keyBtn('Escape', 'Esc', () => tab.send('\x1b'))}
      {keyBtn('Tab', 'Tab', () => tab.send('\t'))}
      {hold('ctrl', 'Ctrl')}
      {hold('alt', 'Alt')}
      {keyBtn('Left', <Icon node={ArrowLeft} size={14} />, () => tab.arrow('D'))}
      {keyBtn('Up', <Icon node={ArrowUp} size={14} />, () => tab.arrow('A'))}
      {keyBtn('Down', <Icon node={ArrowDown} size={14} />, () => tab.arrow('B'))}
      {keyBtn('Right', <Icon node={ArrowRight} size={14} />, () => tab.arrow('C'))}
      {SYMBOLS.map(symbol => keyBtn(symbol, symbol, () => tab.send(symbol)))}
      {readClipboard ? keyBtn('Paste', <Icon node={Copy} size={14} />, () => void readClipboard().then(tab.paste, () => {})) : null}
    </div>
  )
}

function TerminalScreen({ tab }: { tab: Tab }) {
  const { tokens } = useSandTheme()
  const mountXterm = useCallback((node: HTMLDivElement) => tab.mount(node), [tab])

  return (
    <div
      style={{
        position: 'relative',
        minHeight: 0,
        flex: 1,
        backgroundColor: tokens.background,
      }}
      onClick={tab.focus}
    >
      <DomBridge
        mount={mountXterm}
        style={{
          position: 'absolute',
          inset: 0,
          padding: '4px 4px 4px 12px',
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
        }}
      />
    </div>
  )
}

async function closeTab(kit: Kit, shelf: Shelf, event: ReactMouseEvent<HTMLButtonElement>) {
  const tab = shelf.selected.get()
  if (!tab) return
  const ask = kit.confirm(event.nativeEvent)
  if (!(await tab.busy())) return tab.end()
  ask({
    id: 'close',
    label: 'Close',
    icon: 'trash',
    danger: true,
    confirm: 'A command is still running here. Close the terminal and stop it?',
    run: tab.end,
  })
}

export function TerminalDrawerHead({ parts, route }: { parts: Parts; route: () => Route }) {
  const mode = useSignal(parts.themeMode)
  return (
    <SandThemeProvider mode={mode}>
      <TerminalDrawerHeadInner parts={parts} route={route} />
    </SandThemeProvider>
  )
}

function TerminalDrawerHeadInner({ parts, route }: { parts: Parts; route: () => Route }) {
  const { tokens } = useSandTheme()
  const shelf = useCurrentShelf(parts, route)
  const tabsDerived = useMemo(() => derive(() => shelf?.tabs() ?? []), [shelf])
  useEffect(() => () => tabsDerived.dispose(), [tabsDerived])
  const tabs = useSignal(tabsDerived)
  const selected = useComputed(() => shelf?.selected.get())
  const failure = useComputed(() => shelf?.failure.get() ?? '')

  if (!shelf) return null

  return (
    <div style={{ display: 'flex', minWidth: 0, flex: 1, alignItems: 'center', gap: 4 }}>
      {tabs.length > 1 ? (
        <div style={{ display: 'flex', minWidth: 0, alignItems: 'center', gap: 4, overflowX: 'auto', scrollbarWidth: 'none' }}>
          {tabs.map((tab, index) => {
            const active = selected === tab
            return (
              <Button
                key={index}
                size="sm"
                variant={active ? 'primary' : 'default'}
                aria-label={`Terminal ${index + 1}`}
                aria-pressed={active || undefined}
                onClick={() => shelf.pick(tab)}
                style={{ borderRadius: 9999 }}
              >
                {String(index + 1)}
              </Button>
            )
          })}
        </div>
      ) : null}
      <IconButton size="sm" label="New terminal" title="New terminal" icon={<Icon node={Plus} size={14} />} onClick={shelf.add} />
      <span
        style={{
          minWidth: 0,
          flex: 1,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          fontSize: 12,
          color: tokens.colorMuted,
        }}
      >
        {failure}
      </span>
      <IconButton
        size="sm"
        label="Close this terminal"
        title="Close this terminal"
        icon={<Icon node={Trash2} size={14} />}
        onClick={event => void closeTab(parts.kit, shelf, event)}
      />
    </div>
  )
}

export function TerminalDrawer({ parts, route }: { parts: Parts; route: () => Route }) {
  const mode = useSignal(parts.themeMode)
  return (
    <SandThemeProvider mode={mode}>
      <TerminalDrawerInner parts={parts} route={route} />
    </SandThemeProvider>
  )
}

function TerminalDrawerInner({ parts, route }: { parts: Parts; route: () => Route }) {
  const { tokens } = useSandTheme()
  const shelf = useCurrentShelf(parts, route)
  const selected = useComputed(() => shelf?.selected.get())
  const isPhone = useComputed(() => parts.shell.state() === 'phone')

  return (
    <div
      style={{
        display: 'flex',
        minHeight: 0,
        flex: 1,
        flexDirection: 'column',
        backgroundColor: tokens.background,
      }}
    >
      {selected ? <TerminalScreen tab={selected} /> : null}
      {isPhone && selected ? <KeyRow tab={selected} /> : null}
    </div>
  )
}

export const drawerHead = (parts: Parts, route: () => Route): HTMLElement => {
  ensureFlexStyle()
  const host = document.createElement('div')
  host.setAttribute('data-sand-term-head', '')
  host.style.cssText = 'display:flex;min-width:0;flex:1;align-items:center'
  const unmount = mountReact(<TerminalDrawerHead parts={parts} route={route} />, host, { withProvider: false })
  registerInScope(unmount)
  return host
}

export const drawer = (parts: Parts, route: () => Route): HTMLElement => {
  ensureFlexStyle()
  const host = document.createElement('div')
  host.setAttribute('data-sand-term-root', '')
  host.style.cssText = 'display:flex;min-height:0;flex:1;flex-direction:column;width:100%;height:100%'
  const unmount = mountReact(<TerminalDrawer parts={parts} route={route} />, host, { withProvider: false })
  registerInScope(unmount)
  return host
}
