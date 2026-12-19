import { useSignal } from '@sand/reactive'
import { type PointerEvent, useState } from 'react'
import type { Bar, Bars, Range, Report } from '../../contract'
import { expand, widthMs } from '../../series'
import { share } from '../format'
import type { Model } from '../model'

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
    <span className={['h-1 w-3 rounded-full', look].join(' ')} />
    {label}
  </span>
)

const middle = { '5m': '-2m 30s', '15m': '-7m 30s', '1h': '-30m' }

function Inspection({ bars, range }: { bars: Bars; range: Range }) {
  const [index, setIndex] = useState<number>()
  const count = bars.values.length
  const bar = index === undefined ? undefined : bars.values[index]
  const time = index === undefined ? undefined : new Date((bars.end - count + 1 + index) * widthMs[range])
  const inspect = (event: PointerEvent<HTMLDivElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect()
    setIndex(Math.max(0, Math.min(count - 1, Math.floor(((event.clientX - left) / width) * count))))
  }
  return (
    <div
      className="absolute inset-0 touch-pan-y"
      onPointerDown={inspect}
      onPointerMove={inspect}
      onPointerLeave={() => setIndex(undefined)}
      onPointerCancel={() => setIndex(undefined)}
    >
      {index !== undefined && time && (
        <>
          <div className="pointer-events-none absolute inset-y-0 rounded-sm bg-neutral-100/10" style={{ left: `${(index / count) * 100}%`, width: `${100 / count}%` }} />
          <div className="ui-metric absolute inset-x-0 bottom-full mb-2 flex justify-between gap-1 bg-neutral-950 text-xs text-neutral-200">
            <span>{time.toLocaleTimeString([], { hour12: false })}</span>
            {bar ? (
              <>
                <span>CPU {share(bar.cpu)}</span>
                <span>Memory {share(bar.memory)}</span>
              </>
            ) : (
              <span>No samples</span>
            )}
          </div>
        </>
      )}
    </div>
  )
}

export function Chart({ model, report, legacyRange }: { model: Model; report: Report; legacyRange?: Range }) {
  const range = useSignal(model.range)
  const bars = 'series' in report ? expand(report.series[range]) : report.bars
  if (legacyRange && legacyRange !== range) return <div className="ui-tile h-36 bg-neutral-950" />
  return (
    <div className="ui-tile flex flex-col gap-2 bg-neutral-950 p-3">
      <div className="flex gap-4 text-xs text-neutral-400">
        {key('bg-neutral-600', 'CPU')}
        {key('bg-neutral-100 opacity-75', 'Memory used')}
      </div>
      <div className="relative flex h-20 items-end gap-1 pt-1" role="img" aria-label="CPU and memory over time">
        {bars.values.map(pair)}
        <Inspection bars={bars} range={range} />
      </div>
      <div className="ui-metric flex justify-between text-xs text-neutral-400">
        <span>-{range}</span>
        <span>{middle[range]}</span>
        <span>Now</span>
      </div>
    </div>
  )
}
