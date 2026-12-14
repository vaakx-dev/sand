import { slot, reactView } from '@sand/web-client/web/contract'
import { transcript } from '@sand/transcript/contract'
import { kit } from '@sand/ui-kit/contract'
import { models } from '@sand/web-client/contract'
import { definePlugin } from 'drydock'
import type { HandoffEntry } from '../entry'

export default definePlugin({
  name: 'handoff-row',
  description: 'Shows in the chat where a different model was brought up to date, and how much of the chat it was given',
  inject: { kit },
  apply(ctx) {
    const text = ({ model, selected, omitted }: HandoffEntry) => {
      const name = ctx.get(models)?.info(model)?.label ?? model
      return `Handed over to ${name} · ${selected} of ${selected + omitted} items`
    }
    ctx.watch(
      transcript,
      found =>
        found &&
        found.entry('handoff', entry => {
          const handoff = entry.data as HandoffEntry
          return ctx.kit.markerLine({ icon: 'via' }, reactView(<span title={`${handoff.tokens} bytes of context`}>{slot(text(handoff))}</span>))
        }),
    )
  },
})
