import { agents } from '@sand/agents/contract'
import { sessions } from '@sand/chats/contract'
import { computers } from '@sand/computers/contract'
import { media } from '@sand/media/contract'
import { tools } from '@sand/tools/contract'
import { definePlugin } from 'drydock'
import { Chooser } from './chosen'
import { computerTool, group } from './tools'

export default definePlugin({
  name: 'computer-tools',
  description:
    "computer tool: the agent sees and uses computers, by default the last one named in the chat, a bot's chosen one or the only browser; off until the user turns them on",
  inject: { computers, tools, media, sessions },
  apply(ctx) {
    ctx.effect(() =>
      ctx.tools.group({ name: group, label: 'Computer use', summary: 'see and use browsers and desktops: screenshots, UI elements, clicks and typing', load: 'off' }),
    )
    const chooser = new Chooser({ computers: ctx.computers, agents: () => ctx.get(agents), sessions: ctx.sessions })
    ctx.effect(() => ctx.tools.register(computerTool(ctx.computers, ctx.media, chooser)))
  },
})
