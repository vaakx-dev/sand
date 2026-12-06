import { agents } from '@sand/agents/contract'
import { sessions } from '@sand/chats/contract'
import { computers } from '@sand/computers/contract'
import { notify } from '@sand/devices-notify/contract'
import { type ConversationRef, toolContent } from '@sand/engine/contract'
import { orchestrator } from '@sand/orchestrator/contract'
import { paths } from '@sand/paths/contract'
import { server } from '@sand/server/contract'
import { tools } from '@sand/tools/contract'
import { oneLine } from '@sand/util'
import { openVault } from '@sand/vault'
import { definePlugin } from 'drydock'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { logins, loginsToolGroup, loginsWire } from './contract'
import { responsibleFor } from './responsible'
import { serveLogins } from './serve'
import { createLogins, type Data } from './service'
import { loginTool } from './tools'
import type { ToolDeps } from './tools/deps'
import { type CodeAnswer, createWaits, type SecretAnswer } from './waits'

const noticeChars = 180

export default definePlugin({
  name: 'logins',
  description:
    'Saved logins: keeps website logins and keys encrypted or points at them in Bitwarden or 1Password, fills them into the browser or a command for the bots and threads allowed to use them, logs every use and blanks their values out of tool results',
  inject: { paths, tools },
  config: z
    .object({
      keychain: z.boolean().default(true),
      bw: z.string().min(1).default('bw'),
      bws: z.string().min(1).default('bws'),
      op: z.string().min(1).default('op'),
    })
    .prefault({}),
  async apply(ctx, { keychain, bw, bws, op }) {
    await rm(join(ctx.paths.home, 'secrets'), { recursive: true, force: true }).catch(error => ctx.report(error))
    const vault = await openVault<Data>(ctx.paths.home, 'logins', keychain && Bun.env.SAND_KEYCHAIN !== 'off' ? Bun.secrets : undefined)
    const agentRegistry = () => ctx.get(agents)
    const threads = () => ctx.get(sessions)
    const title = (conversation: ConversationRef) =>
      agentRegistry()?.get(conversation.id)?.name || ctx.get(orchestrator)?.label(conversation) || threads()?.open(conversation.id)?.title || conversation.id
    const needs = (conversation: ConversationRef, text: string) => {
      const found = ctx.get(orchestrator)
      const acting = found?.actingOf(conversation) ?? conversation
      const hasLead = Boolean(found?.parentOf(acting))
      const target = hasLead ? acting : conversation
      void ctx
        .get(notify)
        ?.routeAttention(
          { agentId: target.id, role: target.owner },
          {
            kind: 'needs',
            title: title(conversation),
            text: oneLine(text, noticeChars),
            ...(hasLead && { leadNote: 'Use login_manage to share a saved login or answer waiting secret and code requests.' }),
          },
        )
        .catch(error => ctx.report(error))
    }
    const runtime = createLogins(vault, await vault.read(), {
      commands: { bitwarden: bw, 'bitwarden-secrets': bws, '1password': op },
      responsible: responsibleFor({ agents: agentRegistry, sessions: threads, orchestrator: () => ctx.get(orchestrator) }),
      title,
      needs,
      changed: () => ctx.get(server)?.broadcast(loginsWire, runtime.state()),
    })
    const asks = { secrets: createWaits<SecretAnswer>(), codes: createWaits<CodeAnswer>() }
    ctx.effect(() => () => {
      asks.secrets.cancel()
      asks.codes.cancel()
    })
    ctx.provide(logins, runtime.service)
    ctx.on(toolContent, content => content.map(block => (block.type === 'text' ? { ...block, text: runtime.service.redact(block.text) } : block)))
    serveLogins(ctx, runtime, asks)

    const deps: ToolDeps = {
      logins: runtime,
      agents: agentRegistry,
      sessions: threads,
      computers: () => ctx.get(computers),
      ...asks,
      needs,
    }
    ctx.effect(() => ctx.tools.group({ name: loginsToolGroup, label: 'Saved logins', summary: "use the user's saved website logins and keys without seeing them", load: 'always' }))
    ctx.effect(() => ctx.tools.register(loginTool(deps)))
  },
})
