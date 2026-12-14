import { useSignal } from '@sand/reactive'
import { Banner, Button, useSandTheme, type BannerTone } from '@sand/ui'
import { place } from '@sand/ui-shell/contract'
import { definePlugin } from 'drydock'
import { useEffect, useState } from 'react'
import { toasts, type ToastAction } from './contract'
import { isSticky, toastModel, type Entry, type ToastModel } from './model'

const AUTO_DISMISS_MS = 6000

const TONE_MAP: Record<string, BannerTone> = {
  neutral: 'neutral',
  accent: 'info',
  success: 'success',
  warning: 'warning',
  danger: 'danger',
  run: 'neutral',
  merged: 'success',
}

function ToastCard({ entry, dismiss }: { entry: Entry; dismiss: () => void }) {
  const { tokens } = useSandTheme()
  const toast = useSignal(entry.toast)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)

  const sticky = isSticky(toast)
  const paused = hovered || focused

  useEffect(() => {
    if (sticky || paused) return
    const timer = setTimeout(dismiss, AUTO_DISMISS_MS)
    return () => clearTimeout(timer)
  }, [sticky, paused, dismiss, toast])

  const actions = toast.actions ?? []

  return (
    <div
      style={{
        pointerEvents: 'auto',
        maxWidth: 448,
        width: '100%',
        boxShadow: '0 20px 25px -5px rgba(0,0,0,0.35), 0 8px 10px -6px rgba(0,0,0,0.3)',
      }}
      onPointerEnter={event => {
        if (event.pointerType !== 'touch') setHovered(true)
      }}
      onPointerLeave={event => {
        if (event.pointerType !== 'touch') setHovered(false)
      }}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    >
      <Banner
        tone={TONE_MAP[toast.tone] ?? 'neutral'}
        title={toast.title}
        onDismiss={dismiss}
        action={
          actions.length > 0 ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              {actions.map((action: ToastAction, index: number) => (
                <Button
                  key={index}
                  size="sm"
                  variant={action.primary ? 'default' : 'ghost'}
                  onClick={() => {
                    dismiss()
                    void action.run()
                  }}
                >
                  {action.label}
                </Button>
              ))}
            </div>
          ) : undefined
        }
      >
        {toast.detail ? <div style={{ fontSize: 12, color: tokens.colorMuted }}>{toast.detail}</div> : null}
        {toast.output ? (
          <pre
            style={{
              margin: '6px 0 0 0',
              maxHeight: 160,
              overflow: 'auto',
              borderRadius: 6,
              padding: '6px 8px',
              fontSize: 12,
              lineHeight: '16px',
              backgroundColor: tokens.background,
              color: tokens.colorSecondary,
              border: `1px solid ${tokens.borderColor}`,
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
            }}
          >
            {toast.output}
          </pre>
        ) : null}
      </Banner>
    </div>
  )
}

function ToastStackView({ model }: { model: ToastModel }) {
  const visible = useSignal(model.visible)

  return (
    <div
      style={{
        position: 'fixed',
        left: 0,
        right: 0,
        bottom: 16,
        zIndex: 50,
        pointerEvents: 'none',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 8,
        paddingLeft: 12,
        paddingRight: 12,
      }}
    >
      {visible.map(entry => (
        <ToastCard key={entry.key} entry={entry} dismiss={() => model.dismiss(entry)} />
      ))}
    </div>
  )
}

export default definePlugin({
  name: 'toasts',
  description: 'Short floating messages about what just happened, what failed and what you can do next',
  apply(ctx) {
    const model = toastModel()
    place(ctx, 'overlay', () => <ToastStackView model={model} />, 300)
    ctx.provide(toasts, { show: model.show })
  },
})
