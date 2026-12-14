import { autoUpdate, flip, offset, shift, useFloating, type Placement } from '@floating-ui/react-dom'
import { listen } from '@sand/reactive'
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { MOTION_TRANSITION } from '../tamagui.config'
import { dismissible, modal } from '../utils/layer-stack'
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

export function Popover({
  open,
  onOpenChange,
  trigger,
  children,
  placement = 'bottom-start',
  offsetPx = 6,
  contentStyle,
}: PopoverProps) {
  const { tokens } = useSandTheme()
  const { refs, floatingStyles } = useFloating({
    open,
    placement,
    whileElementsMounted: autoUpdate,
    middleware: [offset(offsetPx), flip(), shift({ padding: 8 })],
  })

  useEffect(() => {
    if (!open) return
    const stopLayer = dismissible(() => onOpenChange(false), { overlay: false })
    const stopOutside =
      typeof document !== 'undefined'
        ? listen<PointerEvent>(document, 'pointerdown', event => {
            const target = event.target as Node | null
            const refEl = refs.reference.current as Element | null
            const floatEl = refs.floating.current
            if (target && (refEl?.contains(target) || floatEl?.contains(target))) return
            onOpenChange(false)
          })
        : () => {}
    return () => {
      stopLayer()
      stopOutside()
    }
  }, [open, onOpenChange, refs.floating, refs.reference])

  return (
    <>
      <span ref={refs.setReference} style={{ display: 'inline-flex' }}>
        {trigger}
      </span>
      {open ? (
        <div
          ref={refs.setFloating}
          role="dialog"
          style={{
            ...floatingStyles,
            zIndex: 60,
            minWidth: 160,
            padding: 6,
            borderRadius: 8,
            border: `1px solid ${tokens.borderColorHover}`,
            backgroundColor: tokens.backgroundElevated,
            color: tokens.color,
            boxShadow: '0 10px 28px rgba(0, 0, 0, 0.36)',
            ...contentStyle,
          }}
        >
          {children}
        </div>
      ) : null}
    </>
  )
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

export function ContextMenu({
  open,
  onOpenChange,
  items,
  anchor,
  trigger,
  placement = 'bottom-start',
}: ContextMenuProps) {
  const { tokens } = useSandTheme()
  const [focusedIndex, setFocusedIndex] = useState(0)
  const { refs, floatingStyles } = useFloating({
    open,
    placement,
    whileElementsMounted: autoUpdate,
    middleware: [offset(4), flip(), shift({ padding: 8 })],
  })

  useEffect(() => {
    if (!anchor) return
    refs.setReference({
      getBoundingClientRect: () => ({
        x: anchor.x,
        y: anchor.y,
        top: anchor.y,
        left: anchor.x,
        right: anchor.x,
        bottom: anchor.y,
        width: 0,
        height: 0,
        toJSON: () => ({}),
      }),
    })
  }, [anchor, refs])

  const selectable = items.filter(item => !item.separator && !item.disabled)

  useEffect(() => {
    if (!open) return
    setFocusedIndex(0)
    const stopLayer = dismissible(() => onOpenChange(false), { overlay: false })
    const stopOutside =
      typeof document !== 'undefined'
        ? listen<PointerEvent>(document, 'pointerdown', event => {
            const target = event.target as Node | null
            if (target && refs.floating.current?.contains(target)) return
            onOpenChange(false)
          })
        : () => {}
    return () => {
      stopLayer()
      stopOutside()
    }
  }, [open, onOpenChange, refs.floating])

  return (
    <>
      {trigger ? (
        <span ref={refs.setReference} style={{ display: 'inline-flex' }}>
          {trigger}
        </span>
      ) : null}
      {open ? (
        <div
          ref={refs.setFloating}
          role="menu"
          tabIndex={-1}
          onKeyDown={event => {
            if (event.key === 'ArrowDown' && selectable.length > 0) {
              event.preventDefault()
              setFocusedIndex(index => (index + 1) % selectable.length)
            } else if (event.key === 'ArrowUp' && selectable.length > 0) {
              event.preventDefault()
              setFocusedIndex(index => (index - 1 + selectable.length) % selectable.length)
            } else if (event.key === 'Enter' && selectable[focusedIndex]) {
              event.preventDefault()
              selectable[focusedIndex]!.onSelect?.()
              onOpenChange(false)
            }
          }}
          style={{
            ...floatingStyles,
            zIndex: 65,
            minWidth: 180,
            padding: 4,
            borderRadius: 8,
            border: `1px solid ${tokens.borderColorHover}`,
            backgroundColor: tokens.backgroundElevated,
            color: tokens.color,
            boxShadow: '0 10px 28px rgba(0, 0, 0, 0.36)',
            display: 'flex',
            flexDirection: 'column',
            gap: 2,
          }}
        >
          {items.map(item => {
            if (item.separator) {
              return (
                <div
                  key={item.id}
                  role="separator"
                  style={{ height: 1, backgroundColor: tokens.borderColor, margin: '4px 6px' }}
                />
              )
            }
            const active = selectable[focusedIndex]?.id === item.id
            return (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                disabled={item.disabled}
                onMouseEnter={() => {
                  const index = selectable.findIndex(entry => entry.id === item.id)
                  if (index >= 0) setFocusedIndex(index)
                }}
                onClick={() => {
                  item.onSelect?.()
                  onOpenChange(false)
                }}
                style={{
                  display: 'flex',
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  width: '100%',
                  height: 30,
                  padding: '0 8px',
                  borderRadius: 4,
                  border: 'none',
                  backgroundColor: active ? tokens.backgroundHover : 'transparent',
                  color: item.danger ? tokens.danger : tokens.color,
                  fontSize: 13,
                  fontFamily: 'inherit',
                  textAlign: 'left',
                  cursor: item.disabled ? 'not-allowed' : 'pointer',
                  opacity: item.disabled ? 0.45 : 1,
                  transition: `background-color ${MOTION_TRANSITION}`,
                }}
              >
                {item.icon ? <span style={{ display: 'inline-flex', flexShrink: 0 }}>{item.icon}</span> : null}
                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {item.label}
                </span>
                {item.shortcut ? (
                  <span style={{ fontSize: 11, color: tokens.colorMuted, flexShrink: 0 }}>{item.shortcut}</span>
                ) : null}
              </button>
            )
          })}
        </div>
      ) : null}
    </>
  )
}

export interface TooltipProps {
  content: ReactNode
  children: ReactNode
  placement?: Placement
}

export function Tooltip({ content, children, placement = 'top' }: TooltipProps) {
  const { tokens } = useSandTheme()
  const [open, setOpen] = useState(false)
  const id = useId()
  const { refs, floatingStyles } = useFloating({
    open,
    placement,
    whileElementsMounted: autoUpdate,
    middleware: [offset(6), flip(), shift({ padding: 6 })],
  })

  return (
    <>
      <span
        ref={refs.setReference}
        aria-describedby={open ? id : undefined}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        style={{ display: 'inline-flex' }}
      >
        {children}
      </span>
      {open ? (
        <div
          id={id}
          ref={refs.setFloating}
          role="tooltip"
          style={{
            ...floatingStyles,
            zIndex: 90,
            padding: '4px 8px',
            borderRadius: 4,
            border: `1px solid ${tokens.borderColorHover}`,
            backgroundColor: tokens.backgroundElevated,
            color: tokens.color,
            fontSize: 12,
            lineHeight: '16px',
            pointerEvents: 'none',
            whiteSpace: 'nowrap',
            boxShadow: '0 6px 18px rgba(0, 0, 0, 0.28)',
          }}
        >
          {content}
        </div>
      ) : null}
    </>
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
