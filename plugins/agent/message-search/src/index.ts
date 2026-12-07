import { agents } from '@sand/agents/contract'
import { sessionEntry, sessionRemove, sessions } from '@sand/chats/contract'
import { runtimeDrain } from '@sand/host-runtimes/contract'
import { ledger } from '@sand/ledger/contract'
import { mcpTools } from '@sand/mcp-server/contract'
import { server } from '@sand/server/contract'
import { definePlugin } from 'drydock'
import type { ConversationRole } from './contract'
import { messagesSearch } from './contract'
import { Keeper } from './keeper'
import { type Chats, searchMessages } from './search'
import { Store } from './store'
import { offerSearchTool } from './tools'

export default definePlugin({
  name: 'message-search',
  description: 'Keeps an index of the words said in threads and bots in sand.db, current as messages arrive, so Search, agents and the sand search command find messages fast',
  inject: { ledger, sessions },
  apply(ctx) {
    const roleOf = (id: string): ConversationRole =>
      ctx.get(agents)?.get(id)?.role ?? (ctx.sessions.open(id)?.kind === 'agent' ? 'sub' : 'thread')
    const store = new Store(ctx.ledger, roleOf)
    const keeper = new Keeper(store, error => ctx.report(error))

    const agentTitle = (id: string) => ctx.get(agents)?.get(id)?.name

    const chats: Chats = {
      role: roleOf,
      tracks: role => role !== 'bot' || ctx.get(agents) !== undefined,
      title: id => agentTitle(id) ?? ctx.sessions.open(id)?.title,
    }

    ctx.effect(() => () => keeper.stop())
    ctx.on(runtimeDrain, () => keeper.stop())
    ctx.on(sessionEntry, (session, entry) => {
      if (entry.type === 'message' && (session.kind !== 'agent' || !session.parent)) keeper.refresh()
    })
    ctx.on(sessionRemove, id => store.drop(id))
    ctx.watch(mcpTools, found => found && offerSearchTool(found))
    ctx.watch(
      server,
      found =>
        found?.handle(messagesSearch, search => {
          keeper.refresh()
          return { chats: searchMessages(store, chats, search), ...keeper.progress() }
        }),
    )
  },
})
