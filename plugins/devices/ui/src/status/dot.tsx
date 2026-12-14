import type { PcTone } from '@sand/devices-contract'
const colors = { ok: 'bg-success-400', wait: 'bg-warning-400', bad: 'bg-danger-400', off: 'text-neutral-400 ring-1 ring-current ring-inset' }
export const Dot = ({ tone, label }: { tone: PcTone; label: string }) => (
  <span role="img" aria-label={label} title={label} className={`inline-flex h-2 w-2 shrink-0 rounded-full ${colors[tone]}`} />
)
export const StatusLine = ({ tone, label }: { tone: PcTone; label: string }) => (
  <span className="inline-flex items-center gap-1.5">
    <Dot tone={tone} label={label} />
    {label}
  </span>
)
