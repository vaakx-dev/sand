import { agentUpdate } from '@sand/agents/contract'
import { wire } from '@sand/devices-contract'
import { picker } from '@sand/picker/contract'
import { toastsOf } from '@sand/toasts/contract'
import type { MenuAction, Shell } from '@sand/ui-shell/contract'
import { oneLine } from '@sand/util'
import { threadRouteKind } from '@sand/web-client/contract'
import type { ChatContext } from '../context'
import { type ThreadView } from '../contract'

interface MenuParts {
  shell: Shell
  view: ThreadView
}

const renameThread = async (ctx: ChatContext, id: string) => {
  const thread = ctx.threads.get(id)
  const ask = ctx.get(picker)
  if (!thread || !ask) return
  const title = oneLine((await ask.input('Rename thread', thread.info.title)) ?? '')
  if (title) await ctx.threads.update(thread.id, { title })
}

const removeThread = async (ctx: ChatContext, shell: Shell, id: string) => {
  await ctx.threads.remove(id)
  shell.land({ forget: { kind: threadRouteKind, id } })
}

function promoteActions(ctx: ChatContext, shell: Shell, id: string): MenuAction[] {
  const link = ctx.get(wire)
  if (!link) return []
  const toasts = toastsOf(ctx)
  const promote = (role: 'bot' | 'project', label: string, icon: string): MenuAction => ({
    id: `promote-${role}`,
    group: 'role',
    label,
    icon,
    run: () =>
      toasts.attempt(`Couldn't ${label.toLowerCase()}`, async () => {
        await link.call(agentUpdate, { agentId: id, patch: { role } })
        shell.open({ kind: 'bot', id })
      }),
  })
  return [promote('bot', 'Promote to Bot', 'bot'), promote('project', 'Promote to Project', 'folder')]
}

export const threadActions = (ctx: ChatContext, { shell, view }: MenuParts, id: string): MenuAction[] => {
  const thread = ctx.threads.get(id)
  if (!thread) return []
  const rename: MenuAction[] = ctx.get(picker) ? [{ id: 'rename', label: 'Rename…', icon: 'pencil', run: () => renameThread(ctx, id) }] : []
  const promote: MenuAction[] = thread.info.parent || thread.info.kind === 'agent' ? [] : promoteActions(ctx, shell, id)
  const remove: MenuAction[] = thread.running
    ? []
    : [{ id: 'delete', group: 'danger', label: 'Delete', icon: 'trash', danger: true, confirm: `Delete “${view.title(id)}”? This can’t be undone.`, run: () => removeThread(ctx, shell, id) }]
  const shared = ctx.shownChats.actions().map(({ id: action, label, icon, run }): MenuAction => ({ id: action, label, icon, run: () => run(id) }))
  return [...shared, ...rename, ...promote, { id: 'copy-link', label: 'Copy link', icon: 'link', run: () => ctx.kit.copyText(shell.link({ kind: threadRouteKind, id })) }, ...remove]
}
