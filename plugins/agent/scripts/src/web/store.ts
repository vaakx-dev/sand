import type { Entry } from '@sand/chats/contract'
import { sig } from '@sand/reactive'
import type { ToolView } from '@sand/transcript/contract'
import { scriptEntry, type ScriptCall, type ScriptRun, type ScriptUpdate } from '../contract'

interface Known {
  run: ScriptRun
  device: string
}

interface History {
  entries(thread: string): Iterable<Entry> | undefined
  load(thread: string, id: string): Promise<void> | undefined
}

const withCall = (calls: ScriptCall[], call: ScriptCall) => {
  const index = calls.findIndex(known => known.call.id === call.call.id)
  return index < 0 ? [...calls, call] : calls.with(index, call)
}

const createStore = (history: History) => {
  const known = sig(new Map<string, Known>())

  const keep = ({ head, call, calls: snapshot }: ScriptUpdate, device: string) =>
    known.update(all => {
      const calls = snapshot ?? all.get(head.id)?.run.calls ?? []
      return new Map(all).set(head.id, { device, run: { ...head, calls: call ? withCall(calls, call) : calls } })
    })

  const forget = (device: string) => known.update(all => new Map([...all].filter(([, found]) => found.device !== device)))

  const saved = ({ thread, call }: ToolView) => {
    for (const entry of history.entries(thread) ?? []) {
      if (entry.type === scriptEntry && (entry.data as ScriptRun).id === call.id) return entry
    }
  }

  const run = (tool: ToolView) => (saved(tool)?.data as ScriptRun | undefined) ?? known.get().get(tool.call.id)?.run
  const expand = async (tool: ToolView) => {
    const entry = saved(tool)
    if (!entry?.slim) return
    await history.load(tool.thread, entry.id)
    return run(tool)
  }

  return { keep, forget, run, expand }
}

export { createStore }
