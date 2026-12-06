import { agentChangeWire, agentRemoveWire, agentsChangeWire, helloAgents, type AgentSummary } from '@sand/agents/contract'
import { wire, wireHello } from '@sand/devices-contract'
import { settings } from '@sand/settings/contract'
import { toolViews, transcript } from '@sand/transcript/contract'
import { kit } from '@sand/ui-kit/contract'
import { joinDisposers } from '@sand/util'
import { threads } from '@sand/web-client/contract'
import { div, sig } from '@vaakx-dev/vrui'
import { definePlugin } from 'drydock'
import { answerEntry, codeEntry, loginsWire, secretEntry, type AskAnswer, type CodeRequest, type SecretRequest } from '../contract'
import { answerBook } from './cards/ask'
import { codeCard } from './cards/code'
import { secretCard } from './cards/secret'
import { loginStep } from './cards/steps'
import { loginsModel } from './page/model'
import { loginsPages } from './page/pages'

export default definePlugin({
  name: 'logins-web',
  description: "Logins page in settings, and the chat cards where you hand the agent a password or a sign-in code without it seeing them",
  inject: { wire, kit, toolViews },
  apply(ctx) {
    const model = loginsModel(ctx.wire)
    const agents = sig<AgentSummary[] | undefined>(undefined)
    const syncAgents = () => agents.set(ctx.wire.hello(helloAgents) ?? [])
    const load = () => model.load().catch((error: unknown) => ctx.report(error))
    ctx.on(wireHello, () => {
      syncAgents()
      void load()
    })
    if (ctx.wire.ready()) {
      syncAgents()
      void load()
    }
    ctx.effect(() =>
      joinDisposers(
        ctx.wire.on(loginsWire, value => model.state.set(value)),
        ctx.wire.on(agentsChangeWire, list => agents.set(list)),
        ctx.wire.on(agentChangeWire, agent => agents.update(list => (list ? [...list.filter(other => other.id !== agent.id), agent] : [agent]))),
        ctx.wire.on(agentRemoveWire, id => agents.update(list => list?.filter(other => other.id !== id))),
      ),
    )
    ctx.watch(settings, found => found && loginsPages(found, { kit: ctx.kit, wire: ctx.wire, threads: () => ctx.get(threads), model, agents: () => agents.get() }))

    const answers = answerBook()
    const step = loginStep(ctx.toolViews, id => model.find(id)?.name)
    ctx.watch(
      transcript,
      found =>
        found &&
        joinDisposers(
          found.tool('login', step),
          found.entry(secretEntry, (entry, conversation) => {
            const request = entry.data as SecretRequest
            return secretCard(ctx, answers.of(request.id), conversation, request)
          }),
          found.entry(codeEntry, (entry, conversation) => {
            const request = entry.data as CodeRequest
            return codeCard(ctx, answers.of(request.id), conversation, request)
          }),
          found.entry(answerEntry, entry => div({ onMount: () => answers.record(entry.data as AskAnswer) })),
        ),
    )
  },
})
