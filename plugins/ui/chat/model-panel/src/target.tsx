import { reactView, slot } from '@sand/web-client/web/contract'
import type { Picked, PickerTarget } from '@sand/model-picker/contract'
import type { Kit } from '@sand/ui-kit/contract'
import type { Pulse } from '@sand/reactive'
import type { PanelContext } from './context'
import type { ModelTarget } from './contract'

const usesDefaults = (shown: Picked, defaults: Picked) => shown.model === defaults.model && shown.effort === defaults.effort && shown.speed === defaults.speed

const runningNote = ({ banner }: Kit) => <div className="mt-1">{slot(banner({ icon: 'clock', title: 'A turn is running. Changes apply when it finishes.' }))}</div>

const footer = ({ secondaryAction }: Kit, reset: () => void) => (
  <div className="mt-1 flex items-center justify-end gap-2 p-1">{slot(secondaryAction({ size: 'sm', onClick: reset }, 'Reset'))}</div>
)

export const pickerTarget = (ctx: PanelContext, changes: Pulse, target: ModelTarget): PickerTarget => {
  const { kit } = ctx
  const shown = changes.read(() => ctx.modelPicker.resolve(target.settings()))
  const reset = () => target.choose({ model: null, effort: null, speed: null })
  return {
    shown: () => shown.get(),
    set: target.choose,
    key: () => String(changes.version.get()),
    extra: () => [
      target.running?.() && reactView(runningNote(kit)),
      !usesDefaults(shown.get(), ctx.modelPicker.resolve(ctx.models.picks().shown.default ?? {})) && reactView(footer(kit, reset)),
    ],
  }
}
