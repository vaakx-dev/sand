import type { PcIcon, PcMarks, PcTone } from '@sand/devices-contract'
import type { Ui } from '../ui'
import { deferredView } from '@sand/device-screen/deferred'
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
    const view = ui.ctx.pcs.get(pc)
    if (!view) return 'Not one of your PCs'
    const timed = view.status.phase === 'reconnecting' || (view.status.phase === 'offline' && view.seen)
    return statusWords(view, data.nameOf, ui.device(), timed ? data.now.get() : undefined)
  }
  const kind = (pc: string): PcIcon => {
    data.changes.version.get()
    return ui.ctx.pcs.get(pc)?.icon ?? 'desktop'
  }
  const view = (pc: string, icon: boolean) => deferredView(ui.ctx, async () => (await import('./view')).statusView(ui, pc, icon, tone, words, kind))
  return { tone, words, dot: pc => view(pc, false), icon: pc => view(pc, true), why: pc => ui.open.why(pc) }
}
