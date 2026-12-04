import { type LiveBlock, type LiveEvent, llmEvent } from '@sand/accounts/contract'
import { sessionEntry } from '@sand/chats/contract'
import { toolResult, toolStart, turnEnd, turnStart } from '@sand/turns-contract/contract'
import type { LiveSnapshot, Mark } from '../contract'
import type { ServerContext } from '../context'

interface Streaming {
  live: LiveBlock[]
  tools: Map<string, number>
  mark: Mark
}

const insertBlock = (live: LiveBlock[], block: LiveBlock) => {
  const existing = live.findIndex(other => other.index === block.index)
  if (existing >= 0) {
    live[existing] = block
    return
  }
  const before = live.findIndex(other => other.index > block.index)
  if (before < 0) live.push(block)
  else live.splice(before, 0, block)
}

const appendLiveEvent = (live: LiveBlock[], event: LiveEvent) => {
  if (event.type === 'start') {
    live.length = 0
    return
  }
  if (event.type === 'tool_call') {
    insertBlock(live, { type: 'tool', index: event.index, id: event.id, name: event.name, input: '' })
    return
  }
  if (event.type === 'tool_input') {
    const block = live.find(other => other.index === event.index)
    if (block?.type === 'tool') block.input += event.json
    return
  }
  if (event.type === 'block') {
    const block = live.find(other => other.index === event.index)
    if (block && block.type !== 'tool') block.done = true
    return
  }
  if (event.type !== 'text' && event.type !== 'thinking') return
  const block = live.find(other => other.index === event.index)
  if (block && block.type === event.type) {
    block.text += event.text
    return
  }
  insertBlock(live, { type: event.type, index: event.index, text: event.text })
}

export const createLiveTracker = (ctx: ServerContext) => {
  const running = new Map<string, Streaming>()

  ctx.on(turnStart, (session, _prompt, info) => void running.set(session.id, { live: [], tools: new Map(), mark: { turn: info.id, n: 0 } }))
  ctx.on(llmEvent, (event, session) => {
    const streaming = running.get(session.id)
    if (streaming) appendLiveEvent(streaming.live, event)
  })
  ctx.on(sessionEntry, (session, written) => {
    const streaming = running.get(session.id)
    if (streaming && written.type === 'message') streaming.live.length = 0
  })
  ctx.on(toolStart, (call, session, started) => void running.get(session.id)?.tools.set(call.id, started))
  ctx.on(toolResult, (_result, call, session) => {
    running.get(session.id)?.tools.delete(call.id)
    return undefined
  })
  ctx.on(turnEnd, session => void running.delete(session.id))

  const sent = (id: string): Mark | undefined => {
    const streaming = running.get(id)
    if (!streaming) return undefined
    streaming.mark = { turn: streaming.mark.turn, n: streaming.mark.n + 1 }
    return streaming.mark
  }

  const snapshot = (id: string): LiveSnapshot | undefined => {
    const streaming = running.get(id)
    return streaming && { live: streaming.live.map(block => ({ ...block })), tools: Object.fromEntries(streaming.tools), mark: streaming.mark }
  }

  return { sent, snapshot }
}

export type LiveTracker = ReturnType<typeof createLiveTracker>
