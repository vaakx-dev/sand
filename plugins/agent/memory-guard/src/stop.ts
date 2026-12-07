import { agents } from '@sand/agents/contract'
import { type Session, sessions } from '@sand/chats/contract'
import { notify } from '@sand/devices-notify/contract'
import { type Engine, Interruption } from '@sand/engine/contract'
import { backgroundJobs } from '@sand/jobs/contract'
import type { Memory } from '@sand/machine'
import type { ChatMemory } from '@sand/processes/contract'
import { bytes } from '@sand/util'
import type { Context } from 'drydock'

const OUT_OF_MEMORY = 'out of memory'
const UNKNOWN_CHAT = 'A chat'
const WAKE_WINDOW_MS = 10 * 60_000
const SUPPRESSED_NOTE = 'Auto-wake was suppressed after repeated out-of-memory kills in this chat. Send a message when ready to continue.'

interface StopperOptions {
  windowMs?: number
  now?: () => number
}

const noteOf = (chat: ChatMemory, { freeBytes, totalBytes }: Memory) =>
  `Stopped: this PC ran out of memory. Only ${bytes(freeBytes)} of ${bytes(totalBytes)} was free, and this chat's processes used ${bytes(chat.bytes)}, the most of any chat, so sand killed them. Try a lighter way: work in smaller batches, stream data instead of loading it all, or run fewer things at once.`

const kill = (pid: number) => {
  try {
    process.kill(pid, 'SIGKILL')
  } catch {}
}

const nameOf = (ctx: Context, session: Session) => ctx.get(agents)?.get(session.id)?.name || session.title

const tell = (ctx: Context, chat: ChatMemory, { freeBytes }: Memory) => {
  const session = ctx.get(sessions)?.open(chat.conversation)
  const name = (session && nameOf(ctx, session)) || UNKNOWN_CHAT
  const text = `${name} used ${bytes(chat.bytes)} while ${bytes(freeBytes)} was free.`
  const agentRole = session && ctx.get(agents)?.get(session.id)?.role
  const topRole = agentRole === 'bot' || agentRole === 'project' ? agentRole : ('thread' as const)
  const source = session && { agentId: session.id, role: topRole }
  ctx.get(notify)?.routeAttention(source, { kind: 'failed', title: `Stopped · ${OUT_OF_MEMORY}`, text }).catch(error => ctx.report(error))
}

export const createChatStopper = ({ windowMs = WAKE_WINDOW_MS, now = Date.now }: StopperOptions = {}) => {
  const recentKills = new Map<string, number[]>()

  const recordKill = (conversation: string) => {
    const at = now()
    const cutoff = at - windowMs
    const recent = (recentKills.get(conversation) ?? []).filter(time => time > cutoff)
    recent.push(at)
    recentKills.set(conversation, recent)
    return recent.length
  }

  return (ctx: Context, engine: Engine, chat: ChatMemory, memory: Memory) => {
    const kills = recordKill(chat.conversation)
    const wake = kills === 1
    const baseNote = noteOf(chat, memory)
    const note = wake ? baseNote : `${baseNote} ${SUPPRESSED_NOTE}`
    const interruption = new Interruption(OUT_OF_MEMORY, note)
    engine.stop(chat.conversation, interruption)
    const jobs = ctx.get(backgroundJobs)
    if (wake) jobs?.failAll(chat.conversation, note)
    else jobs?.stopAll(chat.conversation, note)
    chat.pids.filter(pid => pid !== process.pid).forEach(kill)
    tell(ctx, chat, memory)
  }
}
