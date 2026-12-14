import type { ImageBlock } from '@sand/chats/contract'
import { clock, media, useSignal } from '@sand/reactive'
import type { ToolViews } from '@sand/transcript/contract'
import { Button, DomBridge, mountReact, useSandTheme } from '@sand/ui'
import type { Kit } from '@sand/ui-kit/contract'
import { useCallback, useMemo } from 'react'
import { sceneNames, type Theme, themeName, type ThemeTrialEntry } from '../../contract'
import type { ThemeModel } from '../model'

const sameTheme = (one: Theme | null, two: Theme | null) => JSON.stringify(one) === JSON.stringify(two)

const countdown = (ms: number) => {
  const seconds = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

function Shot({ views, thread, block, label, height }: { views: ToolViews; thread: string; block: ImageBlock | undefined; label: string; height: number }) {
  const { tokens } = useSandTheme()
  const mount = useCallback(
    (container: HTMLDivElement) => {
      if (!block) return
      const el = views.image(block, thread, {
        class: 'block w-auto max-w-full rounded-md ring-1 ring-neutral-700',
        maxHeight: height,
        alt: `${label} screenshot`,
        props: { style: { height: `${height}px` } },
      })
      container.appendChild(el)
      return () => el.remove()
    },
    [views, thread, block, label, height],
  )
  if (!block) return null
  return (
    <div style={{ display: 'flex', minWidth: 0, flexShrink: 1, flexDirection: 'column', gap: 6 }}>
      <DomBridge mount={mount} style={{ display: 'contents' }} />
      <span style={{ fontSize: 12, color: tokens.colorMuted }}>{label}</span>
    </div>
  )
}

function TrialCardView({ views, model, entry, thread }: { views: ToolViews; model: ThemeModel; entry: ThemeTrialEntry; thread: string }) {
  const { tokens } = useSandTheme()
  const narrowSig = useMemo(() => media('(max-width: 767px)'), [])
  const nowSig = useMemo(() => clock(500), [])
  const isNarrow = useSignal(narrowSig)
  const now = useSignal(nowSig)
  const state = useSignal(model.state)
  const saved = useSignal(model.saved)

  const live = state?.trial?.id === entry.trial
  const left = live ? (state?.trial?.until ?? 0) - now : 0
  const kept = !live && sameTheme(saved, entry.theme)
  const back = themeName(entry.previous)
  const scene = entry.theme.scene ? sceneNames[entry.theme.scene] : undefined

  const status = live
    ? isNarrow
      ? `Goes back in ${countdown(left)} unless kept`
      : [scene, `goes back to ${back} in ${countdown(left)} unless you keep it`].filter(Boolean).join(' · ')
    : kept
      ? 'Kept · on across sand'
      : `Not kept · went back to ${back}`

  return (
    <div
      className="chat-row"
      data-theme-trial={entry.trial}
      style={{
        margin: '12px 0',
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        borderRadius: 12,
        backgroundColor: tokens.backgroundHover,
        padding: 12,
      }}
    >
      {entry.desktop || entry.phone ? (
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12 }}>
          <Shot views={views} thread={thread} block={entry.desktop} label="Desktop" height={isNarrow ? 132 : 200} />
          <Shot views={views} thread={thread} block={entry.phone} label="Phone" height={isNarrow ? 132 : 200} />
        </div>
      ) : null}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px' }}>
        <div style={{ display: 'flex', minWidth: 0, flex: 1, flexDirection: 'column', gap: 4 }}>
          <span style={{ fontSize: 14, fontWeight: 600, color: tokens.color }}>{themeName(entry.theme)}</span>
          <div style={{ display: 'flex', minWidth: 0, alignItems: 'center', gap: 6 }}>
            {[entry.theme.base, entry.theme.accent]
              .filter((hex): hex is string => hex !== undefined)
              .map((hex, index) => (
                <span
                  key={index}
                  style={{
                    display: 'block',
                    width: 12,
                    height: 12,
                    flexShrink: 0,
                    borderRadius: 3,
                    backgroundColor: hex,
                    boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.15)',
                  }}
                />
              ))}
            <span style={{ fontSize: 12, color: tokens.colorMuted }}>{status}</span>
          </div>
        </div>
        {live ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Button size="sm" variant="default" onClick={() => void model.decide(entry.trial, false)}>
              Undo
            </Button>
            <Button size="sm" variant="primary" onClick={() => void model.decide(entry.trial, true)}>
              Keep
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  )
}

export const trialCard = (_kit: Kit, views: ToolViews, model: ThemeModel, entry: ThemeTrialEntry, thread: string): HTMLElement => {
  const host = document.createElement('div')
  host.style.display = 'contents'
  mountReact(<TrialCardView views={views} model={model} entry={entry} thread={thread} />, host)
  return host
}
