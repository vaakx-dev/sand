import type { BotSummary } from '@sand/bots/contract'
import type { Subject } from '@sand/ui-shell/contract'
import type { Parts } from './parts'

const botSubject = (parts: Parts) => (bot: BotSummary): Subject => {
  const chat = parts.chat(bot.id)
  return { session: bot.id, owner: 'bot', device: chat?.device ?? parts.ctx.threads.device(), cwd: chat?.info.cwd ?? bot.folder }
}

export { botSubject }
