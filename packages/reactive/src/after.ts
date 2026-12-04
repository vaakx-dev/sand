import { collectScope, onTimeout } from '@vaakx-dev/vrui'
import type { Context } from 'drydock'

const after = (ms: number, run: () => void) => collectScope(() => onTimeout(run, ms)).value

const coalesced = (ctx: Context, run: () => void) => {
  let pending: (() => void) | undefined
  ctx.effect(() => () => pending?.())
  return () => {
    pending ??= after(0, () => {
      pending = undefined
      run()
    })
  }
}

export { after, coalesced }
