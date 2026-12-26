import { models, modelsChange, threadChange, threadSelect } from '@sand/web-client/contract'
import { pulse } from '@sand/reactive'
import type { PanelContext } from './context'

export const modelChanges = (ctx: PanelContext) => {
  const changes = pulse(ctx, [modelsChange, threadSelect], [models])
  const stateKey = () => JSON.stringify([ctx.models.state(), ctx.threads.current()?.running ?? false])
  let lastKey = stateKey()
  let version = ctx.threads.current()?.version
  const remember = () => {
    version = ctx.threads.current()?.version
    lastKey = stateKey()
  }
  ctx.on(modelsChange, remember)
  ctx.on(threadSelect, remember)
  ctx.on(threadChange, id => {
    const thread = ctx.threads.current()
    if (!thread || id !== thread.id || thread.version === version) return
    version = thread.version
    const key = stateKey()
    if (key === lastKey) return
    lastKey = key
    changes.bump()
  })
  return changes
}
