import { botName, type BotSummary } from '@sand/bots/contract'
import type { ContextMenu } from '@sand/ui-kit/contract'
import type { Row } from '@sand/ui-shell/contract'
import { dollars } from '@sand/util'
import { span, type Sig } from '@vaakx-dev/vrui'
import { deleteAction, pauseAction, profileAction } from '../actions'
import { toCheck } from '../memory/health'
import type { Parts } from '../parts'
import { botStatus, faceStateOf, heldText, memberLine, workingSince } from '../work'

export interface Member {
  bot: BotSummary
  lead: BotSummary
}

const memoryMark = (parts: Parts, bot: BotSummary) => {
  const count = toCheck(parts.remembering.get() ? parts.memory.health(bot.id) : undefined)
  return count ? span({ title: `${count} memory entries to check` }, parts.ctx.kit.badge('warning', parts.ctx.kit.icon('brain', 'sm'), String(count))) : null
}

const spendMark = ({ spent }: BotSummary) => (spent > 0 ? span({ class: 'tabular-nums' }, dollars(spent)) : null)

const trailOf = (parts: Parts, bot: BotSummary) => {
  const marks = [memoryMark(parts, bot), spendMark(bot)].filter(mark => mark !== null)
  return marks.length ? () => marks : undefined
}

const rowOf = (parts: Parts, { bot, lead }: Member): Row => {
  const chat = parts.chat(bot.id)
  const detail = memberLine(bot, lead, chat) ?? (bot.domain || undefined)
  const held = heldText(bot)
  const status = botStatus(bot, chat)
  const at = workingSince(bot) ?? bot.last?.at
  const trail = trailOf(parts, bot)
  return {
    id: bot.id,
    label: botName(bot),
    lead: () => {
      const state = faceStateOf(bot, chat)
      return parts.ctx.kit.botFace(bot.id, bot.color, 32, state ? { state } : {})
    },
    ...(held && { end: held }),
    ...(status && { status }),
    ...(at !== undefined && { at }),
    ...(detail && { detail: () => detail }),
    ...(trail && { trail }),
  }
}

export const memberRow = (parts: Parts, menu: ContextMenu, member: Sig<Member>) => {
  const { kit } = parts.ctx
  const open = () => parts.open(member.get().bot.id)
  const spec = () => {
    const { bot } = member.get()
    return { title: botName(bot), actions: [profileAction(parts, bot), pauseAction(parts, bot), deleteAction(parts, bot.id, botName(bot))] }
  }
  return kit.workRow({ 'data-member': member.get().bot.id, ...menu.target(spec, open) }, kit.rowBody(() => rowOf(parts, member.get())))
}
