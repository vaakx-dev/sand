import type { ModelInfo } from '@sand/accounts/contract'
import { tokens } from '@sand/util'
import { span } from '@vaakx-dev/vrui'
import type { Scene } from './scene'

const facts = (model: ModelInfo, scene: Scene, mixed: boolean) => {
  const via = mixed ? scene.source(model)?.via : undefined
  return [via && `On ${via}`, model.id === scene.defaults.model && 'Default', model.context && tokens(model.context)].filter(Boolean).join(' · ')
}

export const modelRow = (model: ModelInfo, scene: Scene, mixed = false) => {
  const { listRow, modelLogo } = scene.kit
  const on = model.id === scene.shown.model
  return listRow({
    'data-focus': `model:${model.id}`,
    role: 'menuitemradio',
    'aria-checked': String(on),
    surface: 'raised',
    class: on ? 'bg-neutral-800' : undefined,
    selected: on,
    disabled: scene.offline(scene.source(model)) && !on,
    lead: mixed ? modelLogo(model.provider, 16) : undefined,
    title: model.label,
    trail: [
      scene.fresh(model) && span({ class: 'ui-pill bg-neutral-800 px-1.5 py-px text-xs font-medium text-neutral-200' }, 'New'),
      scene.target.badge?.(model),
      span({ class: 'ui-metric' }, facts(model, scene, mixed)),
    ],
    ...scene.menu.target(() => scene.menuOf(model), () => scene.pick(model)),
  })
}
