import type { Bar } from '../../contract'

const percentHeight = (fraction: number) => ({ height: `${Math.max(2, fraction * 100)}%` })

const pair = (bar: Bar | null, index: number) => (
  <div key={index} className="flex h-full flex-1 items-end gap-px">
    {bar && (
      <>
        <div className="flex-1 rounded-t-sm bg-neutral-600" style={percentHeight(bar.cpu)} />
        <div className="flex-1 rounded-t-sm bg-neutral-100 opacity-75" style={percentHeight(bar.memory)} />
      </>
    )}
  </div>
)

const key = (look: string, label: string) => (
  <span className="flex items-center gap-1.5">
    <span className={['h-1 w-3 rounded-full', look].filter(Boolean).join(' ')} />
    {label}
  </span>
)

export const chart = (bars: (Bar | null)[]) => (
  <div className="ui-tile flex flex-col gap-2 bg-neutral-950 p-3">
    <div className="flex gap-4 text-xs text-neutral-500">
      {key('bg-neutral-600', 'CPU')}
      {key('bg-neutral-100 opacity-75', 'Memory used')}
    </div>
    <div className="flex h-20 items-end gap-1 pt-1" role="img" aria-label="CPU and memory over time">
      {bars.map(pair)}
    </div>
  </div>
)
