import { autoUpdate, flip, offset, shift, useFloating, type Placement } from '@floating-ui/react-dom'
import { Button } from './Buttons'
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, type ComponentPropsWithRef, type CSSProperties, type ReactNode } from 'react'
import { MOTION_TRANSITION } from '../theme'
import { modal, popupLayer } from '../utils/layer-stack'
import { useSandTheme } from './SandThemeProvider'

export interface PopoverProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  trigger: ReactNode
  children: ReactNode
  placement?: Placement
  offsetPx?: number
  contentStyle?: CSSProperties
}

export function Popover(props: PopoverProps) {
  return <FloatingPanel {...props} />
}

export interface ContextMenuItem {
  id: string
  label: ReactNode
  icon?: ReactNode
  shortcut?: string
  danger?: boolean
  disabled?: boolean
  separator?: boolean
  onSelect?: () => void
}

export interface ContextMenuProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  items: readonly ContextMenuItem[]
  anchor?: { x: number; y: number } | null
  trigger?: ReactNode
  placement?: Placement
}

type Move = (index: number, count: number) => number

const moves: Record<string, Move> = {
  ArrowDown: index => index + 1,
  ArrowUp: index => (index < 0 ? -1 : index - 1),
  Home: () => 0,
  End: (_, count) => count - 1,
}

const menuItemsIn = (node: ParentNode) => [...node.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)')]

export function MenuPanel({ focusFirst, ref, ...props }: ComponentPropsWithRef<'div'> & { focusFirst?: boolean }) {
  const panel = useRef<HTMLDivElement>(null)
  useImperativeHandle(ref, () => panel.current!, [])
  useLayoutEffect(() => {
    if (focusFirst && panel.current) menuItemsIn(panel.current)[0]?.focus()
  }, [focusFirst])
  return (
    <div
      ref={panel}
      role="menu"
      tabIndex={-1}
      onKeyDown={event => {
        const move = moves[event.key]
        if (!move || event.target instanceof HTMLInputElement) return
        event.preventDefault()
        const items = menuItemsIn(event.currentTarget)
        const index = items.findIndex(item => item === document.activeElement)
        items[(move(index, items.length) + items.length) % items.length]?.focus()
      }}
      {...props}
    />
  )
}

interface PanelProps extends Omit<PopoverProps, 'trigger'> {
  trigger?: ReactNode
  anchor?: ContextMenuProps['anchor']
  menu?: boolean
}

function FloatingPanel({ open, onOpenChange, trigger, children, placement = 'bottom-start', offsetPx = 6, anchor, menu, contentStyle }: PanelProps) {
  const { refs, floatingStyles } = useFloating({
    open,
    placement,
    whileElementsMounted: autoUpdate,
    middleware: [offset(offsetPx), flip(), shift({ padding: 8 })],
  })
  useEffect(() => {
    if (anchor) refs.setReference({ getBoundingClientRect: () => new DOMRect(anchor.x, anchor.y) })
  }, [anchor, refs])
  useEffect(() => {
    const node = refs.floating.current
    if (!open || !node) return
    const trigger = refs.reference.current
    return popupLayer(node, () => onOpenChange(false), { overlay: false, trigger: !menu && trigger instanceof Node ? trigger : null })
  }, [open, onOpenChange, refs, menu])
  const style = { ...floatingStyles, ...contentStyle }
  return (
    <>
      {trigger && <span ref={refs.setReference} className="inline-flex">{trigger}</span>}
      {open && (menu ? (
        <MenuPanel ref={refs.setFloating} className="ui-popup ui-menu flex flex-col gap-0.5" style={style} focusFirst>{children}</MenuPanel>
      ) : (
        <div ref={refs.setFloating} role="dialog" className="ui-popup" style={style}>{children}</div>
      ))}
    </>
  )
}

export function ContextMenu({ items, onOpenChange, ...props }: ContextMenuProps) {
  return (
    <FloatingPanel menu offsetPx={4} onOpenChange={onOpenChange} {...props}>
      {items.map(item => item.separator ? (
        <div key={item.id} role="separator" className="bg-neutral-800" style={{ height: 1, margin: '4px 6px' }} />
      ) : (
        <Button
          key={item.id}
          variant="plain"
          role="menuitem"
          disabled={item.disabled}
          onMouseEnter={event => event.currentTarget.focus()}
          onClick={() => {
            item.onSelect?.()
            onOpenChange(false)
          }}
          className={`flex w-full items-center gap-2 px-2 text-left ${item.danger ? 'text-danger-400' : 'text-neutral-100'}`}
        >
          {item.icon && <span className="inline-flex shrink-0">{item.icon}</span>}
          <span className="min-w-0 flex-1 truncate">{item.label}</span>
          {item.shortcut && <span className="shrink-0 text-neutral-400" style={{ fontSize: 11 }}>{item.shortcut}</span>}
        </Button>
      ))}
    </FloatingPanel>
  )
}

export type SheetDetent = 'half' | 'full'

export interface SheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title?: ReactNode
  footer?: ReactNode
  detent?: SheetDetent
  onDetentChange?: (detent: SheetDetent) => void
  children: ReactNode
  contentStyle?: CSSProperties
}

export function Sheet({
  open,
  onOpenChange,
  title,
  footer,
  detent = 'half',
  onDetentChange,
  children,
  contentStyle,
}: SheetProps) {
  const { tokens } = useSandTheme()
  const panelRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open || !panelRef.current) return
    const previous = typeof document !== 'undefined' ? document.activeElement : null
    return modal(panelRef.current, () => onOpenChange(false), previous)
  }, [open, onOpenChange])

  if (!open) return null

  return (
    <div
      data-sheet-backdrop="true"
      onClick={event => {
        if (event.target === event.currentTarget) onOpenChange(false)
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 70,
        backgroundColor: 'rgba(0, 0, 0, 0.56)',
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'center',
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        data-detent={detent}
        style={{
          width: '100%',
          maxWidth: 560,
          maxHeight: detent === 'full' ? '92vh' : '62vh',
          display: 'flex',
          flexDirection: 'column',
          borderTopLeftRadius: 8,
          borderTopRightRadius: 8,
          border: `1px solid ${tokens.borderColorHover}`,
          backgroundColor: tokens.backgroundElevated,
          color: tokens.color,
          boxShadow: '0 -12px 32px rgba(0, 0, 0, 0.42)',
          transition: `max-height ${MOTION_TRANSITION}`,
          ...contentStyle,
        }}
      >
        <div
          style={{
            display: 'flex',
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            padding: '10px 14px',
            borderBottom: `1px solid ${tokens.borderColor}`,
          }}
        >
          <div style={{ fontSize: 14, fontWeight: 600, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {title}
          </div>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            {onDetentChange ? (
              <button
                type="button"
                aria-label={detent === 'full' ? 'Collapse sheet' : 'Expand sheet'}
                onClick={() => onDetentChange(detent === 'full' ? 'half' : 'full')}
                style={{
                  border: 'none',
                  background: 'transparent',
                  color: tokens.colorMuted,
                  cursor: 'pointer',
                  padding: '4px 6px',
                  fontSize: 12,
                }}
              >
                {detent === 'full' ? '↓' : '↑'}
              </button>
            ) : null}
            <button
              type="button"
              aria-label="Close"
              onClick={() => onOpenChange(false)}
              style={{
                border: 'none',
                background: 'transparent',
                color: tokens.colorMuted,
                cursor: 'pointer',
                padding: '4px 6px',
                fontSize: 16,
                lineHeight: 1,
              }}
            >
              ×
            </button>
          </div>
        </div>
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 14 }}>{children}</div>
        {footer ? (
          <div style={{ padding: '10px 14px', borderTop: `1px solid ${tokens.borderColor}` }}>{footer}</div>
        ) : null}
      </div>
    </div>
  )
}
