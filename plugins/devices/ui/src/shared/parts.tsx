import { Button, Icon } from '@sand/ui'
import { Check, Copy, Bot, Monitor, Laptop, Smartphone, PcCase, HardDrive, Server, Cloud, Cpu, SquareTerminal, Wifi, Globe, Route, Lock, CircleX } from 'lucide'
import { useState, type ReactNode } from 'react'
import type { Ui } from '../ui'
import { removeAction } from './remove'

const icons = {
  bot: Bot,
  monitor: Monitor,
  laptop: Laptop,
  smartphone: Smartphone,
  'pc-case': PcCase,
  'hard-drive': HardDrive,
  server: Server,
  cloud: Cloud,
  cpu: Cpu,
  term: SquareTerminal,
  wifi: Wifi,
  globe: Globe,
  via: Route,
  lock: Lock,
  'circle-x': CircleX,
  check: Check,
}
export type Glyph = keyof typeof icons
export const Mark = ({ name, size = 16 }: { name: Glyph; size?: number }) => <Icon node={icons[name]} size={size} className="text-neutral-400" />
export const Centered = ({ children }: { children: ReactNode }) => (
  <div className="flex flex-col items-center gap-2 py-2 text-center wrap-anywhere">{children}</div>
)
export const Done = ({ title, text }: { title: string; text: ReactNode }) => (
  <Centered>
    <Mark name="check" size={24} />
    <h2 className="ui-section-head">{title}</h2>
    <p>{text}</p>
  </Centered>
)
export const Empty = ({ children }: { children: ReactNode }) => <p className="px-3 py-2 text-xs text-neutral-400">{children}</p>
export const ErrorLine = ({ text, retry }: { text: string; retry?: () => void }) => (
  <div role="alert" className="flex items-center gap-2 px-3 py-2 text-xs text-danger-400">
    {text}
    {retry && (
      <Button size="sm" onClick={retry}>
        Retry
      </Button>
    )}
  </div>
)
export function CopyButton({ text }: { text: string }) {
  const [result, setResult] = useState('Copy')
  return (
    <Button
      size="sm"
      icon={<Icon node={Copy} size={14} />}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          setResult('Copied')
        } catch {
          setResult('Couldn’t copy')
        }
      }}
    >
      {result}
    </Button>
  )
}
export const CopyBox = ({ text }: { text: string }) => (
  <div className="flex items-start gap-2 rounded-md bg-neutral-900 p-2">
    <code className="min-w-0 flex-1 whitespace-pre-wrap wrap-anywhere">{text}</code>
    <CopyButton key={text} text={text} />
  </div>
)
export function Remove({ ui, id, close }: { ui: Ui; id: string; close?(): void }) {
  const [confirm, setConfirm] = useState(false)
  const action = removeAction(ui, id)
  return (
    <>
      {confirm && (
        <>
          <span>{action.confirm}</span>
          <Button size="sm" onClick={() => setConfirm(false)}>
            Cancel
          </Button>
        </>
      )}
      <Button
        size="sm"
        variant={confirm ? 'danger' : 'default'}
        onClick={async () => {
          if (!confirm) return setConfirm(true)
          setConfirm(false)
          await ui.toasts.attempt('Couldn’t remove device', async () => {
            await action.run()
            close?.()
          })
        }}
      >
        {action.label}
      </Button>
    </>
  )
}
export const SheetBody = ({ children }: { children: ReactNode }) => (
  <div style={{ scrollbarGutter: 'stable' }} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 pt-1 pb-4">
    {children}
  </div>
)
export function Options<T extends string>({
  items,
  value,
  label,
  select,
}: {
  items: { value: T; label: string; disabled?: boolean }[]
  value: T | undefined
  label: string
  select(value: T): void
}) {
  return (
    <div className="flex gap-1 rounded-md bg-neutral-950 p-1" role="group" aria-label={label}>
      {items.map(item => (
        <Button
          key={item.value}
          size="sm"
          aria-pressed={value === item.value}
          variant={value === item.value ? 'default' : 'ghost'}
          disabled={item.disabled}
          onClick={() => select(item.value)}
        >
          {item.label}
        </Button>
      ))}
    </div>
  )
}
