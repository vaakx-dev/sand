import type { Session, ToolCallBlock } from '@sand/chats/contract'

const TOOL_PROGRESS_COALESCE_MS = 50

interface HeldProgress {
  call: ToolCallBlock
  text: string
  session: Session
  timer: Timer
}

export const createProgressCoalescer = (
  send: (call: ToolCallBlock, text: string, session: Session) => void,
  windowMs = TOOL_PROGRESS_COALESCE_MS,
) => {
  const bySession = new Map<string, Map<string, HeldProgress>>()

  const flushCall = (sessionId: string, callId: string) => {
    const calls = bySession.get(sessionId)
    const held = calls?.get(callId)
    if (!held || !calls) return
    clearTimeout(held.timer)
    calls.delete(callId)
    if (calls.size === 0) bySession.delete(sessionId)
    send(held.call, held.text, held.session)
  }

  const push = (call: ToolCallBlock, text: string, session: Session) => {
    let calls = bySession.get(session.id)
    if (!calls) {
      calls = new Map()
      bySession.set(session.id, calls)
    }
    const existing = calls.get(call.id)
    if (existing) {
      existing.call = call
      existing.session = session
      existing.text += text
      return
    }
    const timer = setTimeout(() => flushCall(session.id, call.id), windowMs)
    calls.set(call.id, { call, text, session, timer })
  }

  const flush = (sessionId?: string, callId?: string) => {
    if (sessionId !== undefined && callId !== undefined) return flushCall(sessionId, callId)
    if (sessionId !== undefined) {
      const calls = bySession.get(sessionId)
      if (!calls) return
      for (const id of [...calls.keys()]) flushCall(sessionId, id)
      return
    }
    for (const sid of [...bySession.keys()]) flush(sid)
  }

  const stop = () => {
    for (const calls of bySession.values()) {
      for (const held of calls.values()) clearTimeout(held.timer)
    }
    bySession.clear()
  }

  return { push, flush, stop }
}
