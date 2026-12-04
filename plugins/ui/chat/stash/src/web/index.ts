import { composer } from '@sand/composer/contract'
import { wire, wireHello } from '@sand/devices-contract'
import { toastsOf } from '@sand/toasts/contract'
import { shell } from '@sand/ui-shell/contract'
import { kit } from '@sand/ui-kit/contract'
import { joinDisposers } from '@sand/util'
import { media, onIdle, onTimeout, sig } from '@vaakx-dev/vrui'
import { definePlugin } from 'drydock'
import { stashAdd, stashChange, stashList, stashRemove, type Entry } from '../contract'
import { stashEntry } from './entry'

const FIRST_SCREEN_MS = 3000

export default definePlugin({
  name: 'stash-web',
  description: 'Sets messages aside and brings them back into a chat',
  inject: { wire, kit },
  apply(ctx) {
    const entries = sig<Entry[]>([])
    const phone = media('(max-width: 767px)')
    let loaded = false
    let loading = false
    let stopSchedule: (() => void) | undefined

    const cancelSchedule = () => {
      stopSchedule?.()
      stopSchedule = undefined
    }

    const refresh = () => {
      if (loaded || loading || !ctx.wire.ready()) return
      loading = true
      void ctx.wire
        .call(stashList, {})
        .then(
          list => {
            loaded = true
            entries.set(list)
          },
          error => ctx.report(error),
        )
        .finally(() => {
          loading = false
        })
    }

    const scheduleRefresh = () => {
      if (loaded || loading || stopSchedule || !ctx.wire.ready()) return
      const delay = Math.max(0, FIRST_SCREEN_MS - performance.now())
      stopSchedule = onTimeout(() => {
        stopSchedule = onIdle(() => {
          stopSchedule = undefined
          refresh()
        })
      }, delay)
    }

    const remove = async (entry: Entry) => {
      await ctx.wire.call(stashRemove, { id: entry.id })
      entries.update(list => list.filter(other => other.id !== entry.id))
    }
    const take = (entry: Entry) => void toastsOf(ctx).attempt('Couldn’t remove the stashed message', () => remove(entry))
    ctx.effect(() => cancelSchedule)
    if (ctx.wire.ready()) scheduleRefresh()
    ctx.on(wireHello, () => {
      loaded = false
      scheduleRefresh()
    })
    ctx.effect(() =>
      ctx.wire.on(stashChange, list => {
        loaded = true
        cancelSchedule()
        entries.set(list)
      }),
    )
    ctx.watch(composer, found =>
      found
        ? joinDisposers(
            found.aside(async ({ text, content, chat }) => {
              const added = await ctx.wire.call(stashAdd, { text, content, chat })
              entries.update(list => [added, ...list.filter(other => other.id !== added.id)])
            }),
            found.shared('above', here => stashEntry({ kit: ctx.kit, entries, here, phone: () => phone.get(), frame: () => ctx.get(shell), remove, take }), 100),
          )
        : undefined,
    )
  },
})
