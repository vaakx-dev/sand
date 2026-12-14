import { Children, type ReactNode } from 'react'

const usageSection = (title: string, action: ReactNode, ...body: ReactNode[]) => (
  <section className="flex min-w-0 flex-col">
    <div className="mb-2 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
      <h2 className="ui-section-head px-1 text-neutral-400">{title}</h2>
      {action}
    </div>
    <div className="flex min-w-0 flex-col gap-3">{Children.toArray(body)}</div>
  </section>
)

const usageTile = (extra: string, ...children: ReactNode[]) => (
  <div className={['ui-tile flex flex-col bg-neutral-950', extra].filter(Boolean).join(' ')}>{Children.toArray(children)}</div>
)

export { usageSection, usageTile }

export const Swatch = ({ color, opacity }: { color: string; opacity: number }) => (
  <span className="h-2 w-2 shrink-0 rounded-sm" style={{ backgroundColor: color, opacity }} />
)
export const Meta = ({ children }: { children: ReactNode }) => <span className="min-w-0 truncate text-xs text-neutral-500">{children}</span>
export const RowName = ({ children }: { children: ReactNode }) => <span className="min-w-0 truncate text-sm font-medium text-neutral-100">{children}</span>
