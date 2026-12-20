import { composer } from '@sand/composer/contract'
import { wire } from '@sand/devices-contract'
import { listen } from '@sand/reactive'
import { settings } from '@sand/settings/contract'
import { toastsOf } from '@sand/toasts/contract'
import { kit } from '@sand/ui-kit/contract'
import { definePlugin } from 'drydock'
import { clips } from './clips'
import { micButton } from './mic'
import { session } from './session'
import { voiceModel } from './model'
import { voiceItems } from './settings/items'

const PAGE = 'voice'

const MIC_ORDER = 10

export default definePlugin({
  name: 'voice-web',
  description: 'A microphone in the composer that turns what you say into text in your draft, and Settings › Voice to choose where speech becomes text',
  inject: { wire, kit },
  apply(ctx) {
    const model = voiceModel(ctx, ctx.wire)
    const toasts = toastsOf(ctx)
    const dictation = session({ model, storage: clips(), warn: (title, detail) => toasts.show({ tone: 'warning', title, detail }) })
    ctx.effect(() => dictation.dispose)
    ctx.effect(() => listen<KeyboardEvent>(window, 'keydown', event => {
      if (event.key !== 'Escape' || event.isComposing || ctx.kit.hasOpenLayer() || dictation.phase.get() === 'idle') return
      event.preventDefault()
      event.stopPropagation()
      dictation.discard()
    }, true))
    const openSettings = () => ctx.get(settings)?.open(PAGE)
    ctx.watch(settings, found =>
      found?.page({
        id: PAGE,
        label: 'Voice',
        icon: 'mic',
        group: 'everyday',
        order: 30,
        items: voiceItems,
        body: () => import('./settings/page').then(({ voicePage }) => () => voicePage(ctx.kit, model, () => ctx.get(settings)?.open('accounts'))),
      }),
    )
    ctx.watch(composer, found => found?.shared('end', here => micButton({ kit: ctx.kit, model, here, toasts, dictation, openSettings }), MIC_ORDER))
  },
})
