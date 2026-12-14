import { autoUpdate, flip, offset, shift, useFloating } from '@floating-ui/react-dom'
import { useComputed } from '@sand/reactive'
import { DomBridge, dismissible, mountReact, useSandTheme } from '@sand/ui'
import { whenAddressSettled } from '@sand/web-client/contract'
import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ButtonOptions, PickerTarget } from './contract'
import type { Picker } from './deps'
import { ModelPanelView } from './panel/ModelPanel'

function ProviderLogo({ picker, provider }: { picker: Picker; provider: string | undefined }) {
  const mount = useCallback(
    (container: HTMLDivElement) => {
      const el = picker.ctx.kit.modelLogo(provider, 16)
      container.appendChild(el)
      return () => el.remove()
    },
    [picker.ctx.kit, provider],
  )
  return <DomBridge mount={mount} style={{ display: 'contents' }} />
}

function PickerButtonView({
  picker,
  target,
  options,
}: {
  picker: Picker
  target: PickerTarget
  options: ButtonOptions
}) {
  const { tokens } = useSandTheme()
  const { label, look = 'field', opened = false, opener } = options
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])

  const { refs, floatingStyles } = useFloating({
    open,
    placement: 'bottom-end',
    whileElementsMounted: autoUpdate,
    middleware: [offset(6), flip({ padding: 8 }), shift({ padding: 8 })],
  })

  useEffect(() => {
    if (opened) whenAddressSettled(() => setOpen(true))
  }, [opened])

  useEffect(() => {
    if (!opener) return
    return opener(() => setOpen(true))
  }, [opener])

  useEffect(() => {
    if (!open) return
    const stopDismiss = dismissible(close, { overlay: true })
    const onPointerDown = (event: PointerEvent) => {
      const node = event.target as Node | null
      const refEl = refs.reference.current
      const floatEl = refs.floating.current
      if (node && ((refEl instanceof Node && refEl.contains(node)) || (floatEl && floatEl.contains(node)))) return
      if (node instanceof Element && node.closest('[data-menu-layer]')) return
      close()
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      stopDismiss()
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [open, close, refs.reference, refs.floating])

  const shown = useComputed(() => {
    picker.changes.version.get()
    return target.shown()
  })
  const model = picker.ctx.models.info(shown?.model)
  const text = picker.ctx.models.label(shown ?? {})
  const offline = useComputed(() => {
    const source = picker.ctx.models.sources().find(known => known.id === model?.source)
    return source?.pc ? (picker.pcs.online(source.pc) ?? source.online) === false : false
  })
  const tip = [text, offline && 'offline'].filter(Boolean).join(' · ')
  const ariaLabel = `${label}: ${tip}`

  return (
    <>
      <button
        ref={refs.setReference}
        type="button"
        title={tip}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        className={look === 'row' ? 'ui-row' : 'ui-input'}
        style={{
          display: 'flex',
          width: '100%',
          alignItems: 'center',
          gap: 8,
          height: look === 'row' ? 32 : 34,
          padding: '0 8px',
          borderRadius: 6,
          border: look === 'field' ? `1px solid ${tokens.borderColor}` : 'none',
          backgroundColor: look === 'field' ? tokens.background : open ? tokens.backgroundHover : 'transparent',
          color: shown?.model ? tokens.color : tokens.warning,
          fontSize: 13,
          cursor: 'pointer',
          textAlign: 'left',
          boxSizing: 'border-box',
        }}
        onClick={() => setOpen(prev => !prev)}
      >
        <span style={{ display: 'inline-flex', flexShrink: 0 }}>
          <ProviderLogo picker={picker} provider={model?.provider} />
        </span>
        <span style={{ minWidth: 0, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{text}</span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={tokens.colorMuted} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={refs.setFloating}
              role="menu"
              data-dropdown-layer="true"
              className="ui-panel"
              style={{
                ...floatingStyles,
                zIndex: 45,
                width: 432,
                maxWidth: 'calc(100vw - 16px)',
                padding: 10,
                borderRadius: 8,
                backgroundColor: tokens.backgroundStrong,
                border: `1px solid ${tokens.borderColor}`,
                boxShadow: '0 20px 25px -5px rgba(0,0,0,0.45), 0 8px 10px -6px rgba(0,0,0,0.35)',
                boxSizing: 'border-box',
              }}
            >
              <ModelPanelView picker={picker} target={target} close={close} />
            </div>,
            document.body,
          )
        : null}
    </>
  )
}

export const pickerButton = (picker: Picker, target: PickerTarget, options: ButtonOptions): HTMLElement => {
  const host = document.createElement('div')
  host.style.display = 'contents'
  mountReact(<PickerButtonView picker={picker} target={target} options={options} />, host)
  return host
}
