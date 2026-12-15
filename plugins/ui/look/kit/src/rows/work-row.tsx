import type { Row, Status } from '@sand/ui-shell/contract'
import { read } from '@sand/reactive'
import { runLooks } from '@sand/ui'
import { plainButton, rowButton } from '../buttons/button'
import { metaLine, monoMeta, rowTitle, text } from '../heads/text'
import { icon } from '../icons/lucide'
import { classes, content, live, type Child, type Value, type Props } from '../live'
import { age, dot, elapsed, spinner } from '../marks/marks'
import { toneText, type Tone } from '../marks/tones'
import { placeLook, type Surface } from '../surface'

const statusLooks: Partial<Record<Status, { label: string; tone: Tone }>> = {
  running: { label: 'Running', tone: 'run' },
  merging: { label: 'Merging', tone: 'run' },
  waiting: { label: 'Needs you', tone: 'warning' },
  team: { label: 'With the team', tone: 'neutral' },
  ready: { label: 'Ready', tone: 'success' },
  done: runLooks.done,
  failed: runLooks.failed,
  stopped: runLooks.stopped,
}

const statusMark = (tone: Tone) => (tone === 'run' ? spinner('xs') : dot(tone))

const statusTime = ({ status, at, end }: Row) => {
  if (end) return metaLine(end)
  const shown = status && statusLooks[status]
  const running = shown?.tone === 'run'
  const time = at === undefined ? shown?.label : running ? elapsed(at) : age(at)
  if (!time) return null
  return (
    <span title={shown?.label} className={classes('flex shrink-0 items-center gap-1.5 text-xs', running ? toneText.run : 'text-neutral-500')}>
      {shown && statusMark(shown.tone)}
      {time}
    </span>
  )
}

export const branchMeta = (branch: string) => (
  <span className="inline-flex min-w-0 flex-nowrap items-center gap-1" title={branch}>
    {icon('branch', 12)}
    {monoMeta(branch)}
  </span>
)

export const rowBody = (row: () => Row, { form }: { large?: boolean; form?: 'line' | 'stacked' } = {}) =>
  live(() => {
    const item = row()
    const { lead, quiet, label, detail, place, trail } = item
    const title = <span className={classes('flex min-w-0 flex-1 leading-tight', quiet && 'opacity-60')}>{rowTitle(label)}</span>
    const end = statusTime(item)
    return (
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {lead && <span className={classes('flex shrink-0', quiet && 'opacity-50 grayscale')}>{content(lead())}</span>}
        {form === 'line' ? (
          <>
            {content(place?.mark?.())}
            {title}
            {end}
          </>
        ) : (
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex min-w-0 items-center gap-1.5">
              {title}
              {end}
            </div>
            {(detail || place || trail) && (
              <div className="flex min-w-0 flex-nowrap items-center gap-1.5 text-xs leading-snug text-neutral-500">
                {detail
                  ? metaLine(detail())
                  : place && (
                      <span className="inline-flex max-w-1/2 min-w-0 shrink-0 items-center gap-1.5">
                        {content(place.mark?.())}
                        {metaLine(place.label)}
                      </span>
                    )}
                {trail && <span className="flex min-w-0 flex-1 items-center justify-end gap-1.5">{content(trail())}</span>}
              </div>
            )}
          </div>
        )}
      </div>
    )
  })

type Work = Props<HTMLButtonElement> & { current?: Value<boolean>; surface?: Surface; large?: boolean }
export const workRow = ({ current = false, surface = 'page', class: extra, large, ...props }: Work, body: Child) =>
  rowButton(
    {
      'aria-current': () => (read(current) ? 'page' : 'false'),
      ...props,
      class: ['ui-row ui-rail-row group min-h-8 items-center', large && 'min-h-10', placeLook(current, surface), extra],
    },
    body,
  )

export const cardRule = () => <div role="separator" className="mx-2 my-1 h-px bg-neutral-800" />

export const cardCaption = text('div', 'flex min-w-0 items-center px-2 pt-1.5 pb-1 text-xs text-neutral-500')

type Card = Props<HTMLButtonElement> & { lead: Child; end?: Child; menu?: boolean; mono?: boolean }
export const cardItem = ({ lead, end, menu, mono, class: extra, ...props }: Card, ...label: Child[]) => {
  const look = 'ui-row flex w-full min-w-0 items-center gap-3 px-2 py-1.5 touch:py-3 text-left text-sm text-neutral-100'
  const parts = (
    <>
      <span className="inline-flex shrink-0 text-neutral-400">{content(lead)}</span>
      <span className={classes('min-w-0 truncate', end === undefined && 'flex-1', mono && 'font-mono text-xs')}>{content(label)}</span>
      {end !== undefined && (
        <span className="min-w-0 flex-1 truncate text-right text-xs whitespace-nowrap text-neutral-500 tabular-nums">{content(end)}</span>
      )}
      {menu && icon('down', 'xs')}
    </>
  )
  if (!props.onClick)
    return live(() => (
      <div title={read(props.title)} className={classes(look, extra)}>
        {parts}
      </div>
    ))
  return plainButton({ ...props, class: [look, 'hover:bg-neutral-800 aria-expanded:bg-neutral-800', extra] }, parts)
}
