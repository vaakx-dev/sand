import type { Context } from 'drydock'
import { bridgeCollectScope } from './bridge'
import { collectScope, disposeAll } from './scope'

export const owned = <T>(ctx: Context, build: () => T): T => {
  const { value, scope } = collectScope(() => bridgeCollectScope(build))
  ctx.effect(() => () => {
    disposeAll(scope)
    value.dispose()
  })
  return value.value
}
