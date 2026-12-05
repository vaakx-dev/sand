import { botName, botRoute, type BotSummary } from '@sand/bots/contract'
import type { MenuAction } from '@sand/ui-shell/contract'
import type { Parts } from './parts'

const leave = ({ ctx }: Parts, id: string) => {
  const route = ctx.shell.current()
  if (route.kind === botRoute && route.id === id) ctx.shell.land({ forget: { kind: botRoute, id } })
}

export const profileAction = (parts: Parts, bot: BotSummary): MenuAction => ({ id: 'profile', label: 'Profile', icon: 'sliders', run: () => parts.profile(bot.id) })

export const pauseAction = (parts: Parts, bot: BotSummary): MenuAction => ({
  id: 'pause',
  label: bot.paused ? 'Resume' : 'Pause',
  run: () => parts.toasts.attempt(`Couldn’t ${bot.paused ? 'resume' : 'pause'} ${botName(bot)}`, () => parts.store.update(bot.id, { paused: !bot.paused })),
})

export const deleteAction = (parts: Parts, id: string, name: string): MenuAction => ({
  id: 'delete',
  label: 'Delete',
  icon: 'trash',
  danger: true,
  confirm: `Delete ${name}, its chat, plan and memory?`,
  run: async () => {
    await parts.store.remove(id)
    leave(parts, id)
  },
})
