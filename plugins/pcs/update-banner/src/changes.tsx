import { When } from '@sand/web-client/web/contract'
import type { Kit, Surface } from '@sand/ui-kit/contract'
import { capital, plural } from '@sand/util'
import type { BuildChange } from '@sand/util/release'
import { sig } from '@sand/reactive'

const kinds: Record<string, string> = { feat: 'New', fix: 'Fixed', perf: 'Faster' }

const scopeName = (scope: string) => capital(scope.replace(/[-_]/g, ' '))

const isNotable = (change: BuildChange) => change.type in kinds

const changeRow = ({ metaLine }: Kit, change: BuildChange) => (
  <div key={change.commit} className="flex items-baseline gap-3">
    <div className="flex w-12 shrink-0">{metaLine(kinds[change.type] ?? 'Other')}</div>
    <p className="min-w-0 flex-1 wrap-anywhere">
      {change.scope ? <span className="text-neutral-400">{`${scopeName(change.scope)} · `}</span> : null}
      {change.scope ? change.summary : capital(change.summary)}
    </p>
  </div>
)

const otherChanges = (kit: Kit, others: BuildChange[], folded: boolean, surface: Surface) => {
  const { quietButton } = kit
  const open = sig(!folded)
  const label = () => (open.get() ? 'Hide other changes' : `Show ${plural(others.length, 'other change')}`)
  return (
    <div className="flex flex-col gap-2">
      <When source={open}>{() => <div className="flex flex-col gap-2">{others.map(change => changeRow(kit, change))}</div>}</When>
      {folded ? <div className="flex">{quietButton({ size: 'sm', surface, onClick: open.toggle() }, label)}</div> : null}
    </div>
  )
}

export const changesRow = (kit: Kit, changes: BuildChange[], surface: Surface) => {
  const notable = changes.filter(isNotable)
  const others = changes.filter(change => !isNotable(change))
  return kit.sectionRow(
    {},
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      {notable.map(change => changeRow(kit, change))}
      {others.length ? otherChanges(kit, others, notable.length > 0, surface) : null}
    </div>,
  )
}
