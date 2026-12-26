import { pcHello, wire } from '@sand/devices-contract'
import { toolViews, transcript } from '@sand/transcript/contract'
import { kit } from '@sand/ui-kit/contract'
import { threads } from '@sand/web-client/contract'
import { definePlugin } from 'drydock'
import { scriptUpdateWire } from '../contract'
import { scriptStep } from './step'
import { createStore } from './store'

export default definePlugin({
  name: 'scripts-web',
  description: 'Shows scripts and their calls in the chat',
  inject: { wire, kit },
  apply(ctx) {
    const { keep, forget, run, expand } = createStore({
      entries: id => ctx.get(threads)?.get(id)?.entries.values(),
      load: (thread, id) => ctx.get(threads)?.loadEntries(thread, [id]),
    })
    ctx.on(pcHello, forget)
    ctx.effect(() => ctx.wire.on(scriptUpdateWire, keep, { from: 'all' }))
    ctx.watch(toolViews, views => views && ctx.watch(transcript, found => found?.tool('script', scriptStep({ kit: ctx.kit, views, run, expand }))))
  },
})
