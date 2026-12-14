import { useComputed, useSignal } from '@sand/reactive'
import { HybridNode, dismissible, useSandTheme } from '@sand/ui'
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { SheetSize, SheetSpec } from './contract'
import { Z_DIALOG } from './drawer'
import type { Model } from './model'

const SIZE_MAX_WIDTH: Record<SheetSize, number> = {
  sm: 384,
  md: 512,
  lg: 672,
}

const readMaybe = <T,>(value: T | (() => T) | { get(): T }): T => {
  if (typeof value === 'function') return (value as () => T)()
  if (value && typeof value === 'object' && 'get' in value && typeof value.get === 'function') return value.get()
  return value as T
}

function SheetHeadRow({ spec, close }: { spec: SheetSpec; close: () => void }) {
  const { tokens } = useSandTheme()
  const closes = spec.closeButton !== false
  const title = useComputed(() => (spec.title === undefined ? undefined : readMaybe(spec.title)))
  const back = useComputed(() => spec.back?.())
  const headContent = useMemo(() => spec.head?.(close) ?? null, [spec, close])

  if (spec.title === undefined && !spec.head && !spec.back && !closes) return null

  return (
    <div
      style={{
        display: 'flex',
        minHeight: 48,
        flexShrink: 0,
        alignItems: 'center',
        gap: 8,
        overflow: 'hidden',
        paddingTop: 8,
        paddingBottom: 8,
        paddingRight: 8,
        paddingLeft: back ? 8 : 16,
        scrollbarGutter: 'stable',
      }}
    >
      {back ? (
        <button
          type="button"
          aria-label="Back"
          title="Back"
          className="ui-icon-btn"
          style={{
            display: 'inline-flex',
            height: 32,
            width: 32,
            flexShrink: 0,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 6,
            border: 'none',
            cursor: 'pointer',
            backgroundColor: 'transparent',
            color: tokens.colorMuted,
          }}
          onClick={() => back()}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
            <path d="m15 18-6-6 6-6" />
          </svg>
        </button>
      ) : null}
      {title !== undefined ? (
        <h2
          style={{
            minWidth: 0,
            flex: 1,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            fontSize: 14,
            fontWeight: 600,
            color: tokens.color,
            margin: 0,
          }}
        >
          {title}
        </h2>
      ) : null}
      {title === undefined ? (
        <div style={{ display: 'flex', minWidth: 0, flex: 1, alignItems: 'center', gap: 8 }}>
          <HybridNode value={headContent} />
        </div>
      ) : spec.head ? (
        <div style={{ display: 'flex', flexShrink: 0, alignItems: 'center', gap: 8 }}>
          <HybridNode value={headContent} />
        </div>
      ) : null}
      {closes ? (
        <button
          type="button"
          aria-label="Close"
          title="Close"
          className="ui-icon-btn"
          style={{
            display: 'inline-flex',
            height: 32,
            width: 32,
            flexShrink: 0,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 6,
            border: 'none',
            cursor: 'pointer',
            backgroundColor: 'transparent',
            color: tokens.colorMuted,
          }}
          onClick={close}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
            <path d="M18 6 6 18" />
            <path d="m6 6 12 12" />
          </svg>
        </button>
      ) : null}
    </div>
  )
}

function SheetItem({ model, spec }: { model: Model; spec: SheetSpec }) {
  const { tokens } = useSandTheme()
  const phone = useSignal(model.phone)
  const close = useMemo(() => () => model.dismissSheet(spec), [model, spec])
  const label = useComputed(() => readMaybe(spec.label))
  const bodyId = useId()
  const panelRef = useRef<HTMLDivElement | null>(null)
  const [dragY, setDragY] = useState(0)
  const dragStartRef = useRef<number | null>(null)

  const look = spec.look ?? 'form'
  const maxWidth = SIZE_MAX_WIDTH[spec.size ?? 'md']

  const bodyContent = useMemo(() => spec.body(close), [spec, close])
  const footContent = useMemo(() => spec.foot?.(close) ?? null, [spec, close])
  const headContent = useMemo(() => (look === 'list' || look === 'search' ? spec.head?.(close) ?? null : null), [spec, close, look])

  useEffect(() => {
    const panel = panelRef.current
    if (!panel) return
    if (spec.alert) panel.focus()
    return dismissible(close, { overlay: true })
  }, [close, spec.alert])

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    spec.onKeyDown?.(event.nativeEvent)
  }

  const hasGrab = phone && !spec.alert && (look === 'form' || look === 'bare' || look === 'list')
  const isSearch = look === 'search'
  const isViewer = look === 'viewer'

  const overlayStyle: CSSProperties = isViewer
    ? {
        position: 'fixed',
        inset: 0,
        zIndex: Z_DIALOG,
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: 'rgba(10, 10, 10, 0.95)',
        backdropFilter: 'blur(4px)',
      }
    : isSearch
      ? {
          position: 'fixed',
          inset: 0,
          zIndex: Z_DIALOG,
          display: 'flex',
          alignItems: phone ? 'stretch' : 'flex-start',
          justifyContent: 'center',
          backgroundColor: 'rgba(10, 10, 10, 0.75)',
          padding: phone ? 0 : '12vh 24px 24px 24px',
        }
      : {
          position: 'fixed',
          inset: 0,
          zIndex: Z_DIALOG,
          display: 'flex',
          alignItems: phone ? 'flex-end' : 'center',
          justifyContent: 'center',
          backgroundColor: 'rgba(10, 10, 10, 0.75)',
          padding: phone ? 0 : 16,
        }

  const panelStyle: CSSProperties = isViewer
    ? { display: 'flex', minHeight: 0, flex: 1, flexDirection: 'column', outline: 'none' }
    : isSearch
      ? {
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          width: '100%',
          maxWidth: phone ? undefined : maxWidth,
          height: phone ? '100%' : 'auto',
          maxHeight: phone ? '100%' : '70vh',
          borderRadius: phone ? 0 : 8,
          backgroundColor: tokens.background,
          border: phone ? 'none' : `1px solid ${tokens.borderColor}`,
          boxShadow: '0 25px 50px -12px rgba(0,0,0,0.5)',
        }
      : {
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          width: '100%',
          maxWidth: phone ? undefined : maxWidth,
          maxHeight: '85vh',
          borderRadius: phone ? '12px 12px 0 0' : 8,
          backgroundColor: tokens.background,
          border: `1px solid ${tokens.borderColor}`,
          boxShadow: '0 25px 50px -12px rgba(0,0,0,0.5)',
          outline: spec.alert ? 'none' : undefined,
          transform: dragY > 0 ? `translate3d(0, ${dragY}px, 0)` : undefined,
        }

  return (
    <div
      style={overlayStyle}
      onMouseDown={event => {
        if (event.target === event.currentTarget && !isViewer) close()
      }}
    >
      <div
        ref={panelRef}
        data-part="sheet"
        role={spec.alert ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-label={label}
        aria-describedby={spec.alert ? bodyId : undefined}
        tabIndex={spec.alert ? -1 : undefined}
        className={isViewer ? undefined : 'ui-panel'}
        style={panelStyle}
        onKeyDown={handleKeyDown}
      >
        {hasGrab ? (
          <div
            style={{ display: 'flex', height: 20, flexShrink: 0, cursor: 'grab', alignItems: 'center', justifyContent: 'center', touchAction: 'none' }}
            onPointerDown={event => {
              dragStartRef.current = event.clientY
              event.currentTarget.setPointerCapture(event.pointerId)
            }}
            onPointerMove={event => {
              if (dragStartRef.current === null) return
              setDragY(Math.max(0, event.clientY - dragStartRef.current))
            }}
            onPointerUp={() => {
              if (dragStartRef.current === null) return
              dragStartRef.current = null
              if (dragY > 80) close()
              setDragY(0)
            }}
          >
            <div style={{ height: 4, width: 36, borderRadius: 9999, backgroundColor: tokens.borderColor }} />
          </div>
        ) : null}

        {look === 'list' || look === 'search' ? (
          <>
            {headContent ? <HybridNode value={headContent} /> : null}
            <div id={bodyId} style={{ display: 'flex', minHeight: 0, flex: 1, flexDirection: 'column' }}>
              <HybridNode value={bodyContent} />
            </div>
          </>
        ) : (
          <>
            <SheetHeadRow spec={spec} close={close} />
            {look === 'form' ? (
              <>
                <div
                  id={bodyId}
                  style={{
                    display: 'flex',
                    minHeight: 0,
                    flex: 1,
                    flexDirection: 'column',
                    overflowY: 'auto',
                    paddingLeft: 16,
                    paddingRight: 16,
                    paddingBottom: 16,
                    paddingTop: spec.title === undefined && !spec.head && !spec.back && spec.closeButton === false ? 16 : 0,
                  }}
                >
                  <HybridNode value={bodyContent} />
                </div>
                {footContent ? (
                  <div
                    style={{
                      display: 'flex',
                      flexShrink: 0,
                      alignItems: 'center',
                      justifyContent: 'flex-end',
                      gap: 8,
                      borderTop: `1px solid ${tokens.borderColor}`,
                      padding: '12px 16px',
                    }}
                  >
                    <HybridNode value={footContent} />
                  </div>
                ) : null}
              </>
            ) : (
              <div id={bodyId} style={{ display: 'flex', minHeight: 0, flex: 1, flexDirection: 'column' }}>
                <HybridNode value={bodyContent} />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

export function SheetHost({ model }: { model: Model }) {
  const sheets = useSignal(model.sheetsShown)

  return (
    <div style={{ display: 'contents' }}>
      {sheets.map((spec, index) => (
        <SheetItem key={index} model={model} spec={spec} />
      ))}
    </div>
  )
}
