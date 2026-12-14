import type { PcIcon, PcMarks } from '@sand/devices-contract'
import type { Ui } from '../ui'
import { Dot } from './dot'
import { Mark } from '../shared/parts'
import { iconKinds } from '../icon/kinds'
import { reactView } from '@sand/device-screen/web'
import { useComputed } from '@sand/reactive'
export function statusView(ui: Ui, pc: string, icon: boolean, tone: PcMarks['tone'], words: PcMarks['words'], kind: (pc: string) => PcIcon) {
  const { data } = ui
  function Status() {
    const current = useComputed(() => tone(pc))
    const label = useComputed(() => `${data.nameOf(pc)}${icon ? ' · ' : ': '}${words(pc)}`)
    const glyph = useComputed(() => iconKinds[kind(pc)].glyph)
    return icon ? (
      <span role="img" aria-label={label} title={label} className={current === 'ok' ? 'text-neutral-500' : 'text-warning-400'}>
        <Mark name={glyph} size={14} />
      </span>
    ) : (
      <Dot tone={current} label={label} />
    )
  }
  return reactView(<Status />)
}
