import type { PcIcon, PcMarks, PcTone } from '@sand/devices-contract'
import type { Ui } from '../ui'
import { Dot } from './dot'
import { Mark } from '../shared/parts'
import { iconKinds } from '../icon/kinds'
import { reactView } from '@sand/device-screen/web'
import { useComputed } from '@sand/reactive'
import { statusWords, toneOf } from './words'

export const createMarks = (ui: Ui): PcMarks => {
  const { data } = ui
  const tone = (pc: string): PcTone => {
    data.changes.version.get()
    const view = ui.ctx.pcs.get(pc)
    return view ? toneOf(view.status) : 'off'
  }
  const words = (pc: string) => {
    data.changes.version.get()
    data.now.get()
    const view = ui.ctx.pcs.get(pc)
    return view ? statusWords(view, data.nameOf, ui.device()) : 'Not one of your PCs'
  }
  const kind = (pc: string): PcIcon => {
    data.changes.version.get()
    return ui.ctx.pcs.get(pc)?.icon ?? 'desktop'
  }
  function Status({ pc, icon }: { pc: string; icon?: boolean }) {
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
  return { tone, words, dot: pc => reactView(<Status pc={pc} />), icon: pc => reactView(<Status pc={pc} icon />), why: pc => ui.open.why(pc) }
}
