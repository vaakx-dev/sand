import { wire, wireHello } from '@sand/devices-contract'
import { settings } from '@sand/settings/contract'
import { toolViews, transcript } from '@sand/transcript/contract'
import { joinDisposers } from '@sand/util'
import { agents, threads } from '@sand/web-client/contract'
import { definePlugin } from 'drydock'
import { answerEntry, codeEntry, loginsWire, secretEntry, type AskAnswer, type CodeRequest, type SecretRequest } from '../contract'
import { deferredView } from '@sand/device-screen/deferred'
import { answerBook } from './cards/answers'
import { loginSteps } from './cards/steps'
import { loginsModel } from './page/model'
import { loginsPages } from './page/pages'

export default definePlugin({
  name: 'logins-web',
  description: 'Logins page in settings, and the chat cards where you hand the agent a password or a sign-in code without it seeing them',
  inject: { wire, toolViews, agents },
  apply(ctx) {
    const model = loginsModel(ctx.wire)
    const load = () => model.load().catch((error: unknown) => ctx.report(error))
    ctx.on(wireHello, () => void load())
    if (ctx.wire.ready()) void load()
    ctx.effect(() => ctx.wire.on(loginsWire, value => model.state.set(value)))
    ctx.watch(
      settings,
      found =>
        found &&
        loginsPages(found, {
          wire: ctx.wire,
          threads: () => ctx.get(threads),
          model,
          agents: () => (ctx.agents.loaded() ? ctx.agents.list() : undefined),
        }),
    )

    const answers = answerBook()
    const steps = loginSteps(ctx.toolViews, id => model.find(id)?.name)
    ctx.watch(
      transcript,
      found =>
        found &&
        joinDisposers(
          found.tool('login_fill', steps.login_fill),
          found.tool('login_code', steps.login_code),
          found.tool('login_request_secret', steps.login_request_secret),
          found.entry(secretEntry, (entry, conversation) => {
            const request = entry.data as SecretRequest
            return deferredView(ctx, async () => (await import('./cards/secret')).secretCard(ctx, answers.of(request.id), conversation, request))
          }),
          found.entry(codeEntry, (entry, conversation) => {
            const request = entry.data as CodeRequest
            return deferredView(ctx, async () => (await import('./cards/code')).codeCard(ctx, answers.of(request.id), conversation, request))
          }),
          found.entry(answerEntry, entry => deferredView(ctx, async () => (await import('./cards/ask')).recordAnswer(answers, entry.data as AskAnswer))),
        ),
    )
  },
})
