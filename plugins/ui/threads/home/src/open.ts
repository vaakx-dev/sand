import { threadView } from '@sand/chat/contract'
import type { Shell } from '@sand/ui-shell/contract'
import { threadRouteKind } from '@sand/web-client/contract'
import type { Context } from 'drydock'

export const openThread = (ctx: Context, shell: Shell, thread: string) => {
  const view = ctx.get(threadView)
  if (view) return view.open(thread)
  shell.open({ kind: threadRouteKind, id: thread })
}
