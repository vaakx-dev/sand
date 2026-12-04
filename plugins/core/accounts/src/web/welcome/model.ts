import { models, modelsChange, threads, threadSelect, threadsChange } from '@sand/web-client/contract'
import { pulse } from '@sand/reactive'
import { derive, sig } from '@vaakx-dev/vrui'
import type { Context } from 'drydock'
import type { LoginControl } from '../state'

export const welcomeModel = (ctx: Context, control: LoginControl) => {
  const skipped = sig(false)
  const changes = pulse(ctx, [modelsChange, threadSelect, threadsChange], [models, threads])
  const quiet = changes.read(() => !ctx.get(models)?.list().length && !ctx.get(threads)?.current()?.entries.size)
  const signedOut = derive(() => {
    const state = control.state.get()
    return !!state && !state.accounts.some(account => account.signedIn) && !state.remote.length
  })
  const active = derive(() => !skipped.get() && signedOut.get() && quiet.get())

  return { active, signedOut, skip: () => skipped.set(true) }
}
