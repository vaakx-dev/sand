import { shell, type Shell } from '@sand/ui-shell/contract'
import { kit } from '@sand/ui-kit/contract'
import { definePlugin } from 'drydock'
import { picker, type Picker } from './contract'
import { ask } from './input'

export default definePlugin({
  name: 'picker',
  description: 'Input sheets for page prompts',
  inject: { kit },
  apply(ctx) {
    let queue: Promise<unknown> = Promise.resolve()
    const cancels = new Set<() => void>()
    let closed = false

    const turn = <T>(open: (frame: Shell) => Promise<T | undefined>) => {
      const next = queue.then(() => {
        const frame = ctx.get(shell)
        return closed || !frame ? undefined : open(frame)
      })
      queue = next.catch(() => {})
      return next
    }

    const host: Picker = {
      input: (title, value) => turn(frame => ask(ctx.kit, frame, cancels, title, value)),
    }

    ctx.effect(() => () => {
      closed = true
      for (const cancel of [...cancels]) cancel()
    })
    ctx.provide(picker, host)
  },
})
