import type { Context } from 'drydock'
import { collectScope, disposeAll } from './scope'

export const owned = <T>(ctx: Context, build: () => T): T => {
  const { value, scope } = collectScope(build)
  ctx.effect(() => () => disposeAll(scope))
  return value
}
