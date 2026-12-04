import { pulse } from '@sand/reactive'
import { threads, threadsChange } from '@sand/web-client/contract'
import type { Context } from 'drydock'

export const childWatch = (ctx: Context) => {
  const changes = pulse(ctx, [threadsChange], [threads])

  return {
    of(thread: string, call: string) {
      changes.version.get()
      return ctx.get(threads)?.children(thread).find(chat => chat.info.origin === call)
    },
  }
}

export type ChildWatch = ReturnType<typeof childWatch>
