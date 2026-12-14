import { useFrameDrag } from './integrations/drag'
import { useComputed } from '@sand/reactive'
import { type ReactNode } from 'react'
import { ToolIcon } from './controls'

interface PipFrameProps {
  ariaLabel: string
  openLabel: string
  visible: () => boolean
  title: () => string
  onOpenTab: () => void
  onClose: () => void
  screen: ReactNode
  actions: ReactNode[]
}

export function PipFrame({ ariaLabel, openLabel, visible, title, onOpenTab, onClose, screen, actions }: PipFrameProps) {
  const { frame, handle, transform } = useFrameDrag()
  const label = useComputed(title)
  if (!useComputed(visible)) return null
  return (
    <div
      ref={frame}
      aria-label={ariaLabel}
      className="ui-panel pointer-events-auto fixed right-4 bottom-20 z-30 flex w-48 flex-col overflow-hidden rounded-lg border border-neutral-700 bg-neutral-900 shadow-lg"
      style={{ transform }}
    >
      <div className="flex h-8 shrink-0 cursor-move touch-none items-center justify-between gap-1 border-b border-neutral-800 px-2 select-none" {...handle}>
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-neutral-200">{label}</span>
        <ToolIcon title={openLabel} name="external" onClick={onOpenTab} />
        <ToolIcon title="Close mini-player" name="x" onClick={onClose} />
      </div>
      <div className="flex h-64 flex-col p-1.5">{screen}</div>
      <div className="flex shrink-0 items-center justify-center gap-1 border-t border-neutral-800 px-1.5 py-1">{actions}</div>
    </div>
  )
}
