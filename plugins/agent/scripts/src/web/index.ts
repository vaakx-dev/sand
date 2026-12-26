import { pcs, wire } from '@sand/devices-contract'
import { toolViews, transcript, type ToolView } from '@sand/transcript/contract'
import { kit } from '@sand/ui-kit/contract'
import { threads } from '@sand/web-client/contract'
import { definePlugin } from 'drydock'
import { scriptEntry, type ScriptRun } from '../contract'
import { scriptStep } from './step'
import { createStore } from './store'

export default definePlugin({
  name: 'scripts-web',
  description: 'Shows scripts and their calls in the chat',
  inject: { wire, pcs, kit },
  apply(ctx) {
    const store = createStore(ctx, ctx)

    const saved = ({ thread, call }: ToolView) => {
      const chat = ctx.get(threads)?.get(thread)
      if (!chat) return
      for (const entry of chat.entries.values()) {
        if (entry.type === scriptEntry && (entry.data as ScriptRun).id === call.id) return entry
      }
    }

    const run = (tool: ToolView) => (saved(tool)?.data as ScriptRun | undefined) ?? store.run(tool.call.id)
    const expand = async (tool: ToolView) => {
      const entry = saved(tool)
      if (!entry?.slim) return
      await ctx.get(threads)?.loadEntries(tool.thread, [entry.id])
      return run(tool)
    }

    ctx.watch(toolViews, views => views && ctx.watch(transcript, found => found?.tool('script', scriptStep({ kit: ctx.kit, views, run, expand }))))
  },
})
