import type { ReactNode } from 'react'

interface Parts {
  title: ReactNode
  detail?: ReactNode
  children?: ReactNode
  action?: ReactNode
}

export function DeviceSection({ title, detail, action, children, ...marks }: Parts) {
  return (
    <section className="flex min-w-0 flex-col" {...marks}>
      <div className="mb-1.5 flex min-w-0 items-center gap-2 px-1">
        <div className="flex min-w-0 flex-1 flex-col gap-px">
          <h2 className="ui-section-head min-w-0 text-neutral-400">{title}</h2>
          {detail && <p className="ui-section-meta text-neutral-500">{detail}</p>}
        </div>
        {action}
      </div>
      <div className="ui-panel ui-divider-list flex min-w-0 flex-col overflow-hidden bg-neutral-950">{children}</div>
    </section>
  )
}

export function DeviceRow({ title, detail, children, toggle, lead, ...marks }: Parts & { toggle?: boolean; lead?: ReactNode }) {
  return (
    <div
      {...marks}
      className={`ui-settings-row flex items-center ${toggle ? 'flex-nowrap cursor-pointer transition-colors' : 'flex-wrap'}`}
      onClick={
        toggle
          ? event => {
              if (!(event.target as Element).closest('button, a, input, select, textarea, [role="button"]'))
                event.currentTarget.querySelector<HTMLButtonElement>('button[role="switch"]')?.click()
            }
          : undefined
      }
    >
      {lead}
      <div className="ui-settings-label flex flex-col">
        <div className="ui-settings-title min-w-0">{title}</div>
        {detail && <div className="ui-settings-desc">{detail}</div>}
      </div>
      {children && (
        <div data-device-actions="" className="ml-auto flex max-w-full shrink-0 flex-wrap items-center gap-2">
          {children}
        </div>
      )}
    </div>
  )
}
