import { createElement, type ReactNode } from 'react'
import { ToolIcon, actionButton } from './controls'

export function CrashCard({ heading, summary, onSend }: { heading: string; summary: string; onSend(): void }) {
  return (
    <div className="flex flex-col gap-1 rounded-md border border-danger-500/40 bg-danger-950/30 p-2 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate font-semibold text-danger-400">{heading}</span>
        {actionButton({ label: 'Send crash to chat', tone: 'primary', onClick: onSend })}
      </div>
      <p className="line-clamp-2 font-mono text-xs text-neutral-200">{summary}</p>
    </div>
  )
}
export function LogRow({
  ts,
  levelLabel,
  levelClass,
  source,
  message,
}: {
  ts: string
  levelLabel: string
  levelClass: string
  source: string
  message: string
}) {
  return (
    <div className="flex items-baseline gap-1.5 font-mono text-xs leading-snug">
      <span className="shrink-0 text-neutral-500 tabular-nums">{ts.match(/\d{2}:\d{2}:\d{2}/)?.[0] ?? ts}</span>
      <span className={`w-3 shrink-0 text-center ${levelClass}`}>{levelLabel}</span>
      <span className="w-24 shrink-0 truncate text-neutral-400">{source}</span>
      <span className="min-w-0 flex-1 break-words text-neutral-200">{message}</span>
    </div>
  )
}
export const toolsBody = (...children: ReactNode[]) =>
  createElement('div', { className: 'flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2 text-xs' }, ...children)
export const toolsCard = (...children: ReactNode[]) =>
  createElement('div', { className: 'flex flex-col gap-1.5 rounded-md border border-neutral-800 bg-neutral-900 p-2' }, ...children)

interface DrawerProps {
  tab: string
  label: string
  crashes: number
  logs(): void
  tools(): void
  close(): void
  children: ReactNode
}
export function Drawer({ tab, label, crashes, logs, tools, close, children }: DrawerProps) {
  const tabClass = (active: boolean) =>
    `inline-flex h-6 items-center gap-1 rounded px-2 text-xs leading-none font-medium ${active ? 'bg-neutral-800 text-neutral-100' : 'text-neutral-400 hover:text-neutral-200'}`
  return (
    <div className="flex shrink-0 flex-col border-t border-neutral-800">
      <div className="flex shrink-0 items-center justify-between gap-1 px-2 py-1">
        <div className="flex items-center gap-1">
          <button type="button" className={tabClass(tab !== 'closed' && tab !== 'tools')} onClick={logs}>
            {label}
            {crashes > 0 && <span className="rounded bg-danger-500/20 px-1 text-xs font-semibold text-danger-400 tabular-nums">{crashes}</span>}
          </button>
          <button type="button" className={tabClass(tab === 'tools')} onClick={tools}>
            Device Tools
          </button>
        </div>
        {tab !== 'closed' && <ToolIcon name="x" title="Collapse drawer" onClick={close} />}
      </div>
      {tab !== 'closed' && <div className="flex h-64 flex-col border-t border-neutral-800">{children}</div>}
    </div>
  )
}
