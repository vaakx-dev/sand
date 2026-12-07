import { isTopLevel } from '@sand/agents/contract'
import type { ToolContext } from '@sand/tools/contract'
import { answerEntry, type AskAnswer, type Login, secretEntry, type SecretRequest } from '../contract'
import { onceLife } from '../service'
import { siteOf } from '../site'
import type { SecretAnswer, Unanswered } from '../waits'
import type { ToolDeps } from './deps'

interface RequestSecretInput {
  title: string
  reason: string
  placeholder?: string
  site?: string
  once: boolean
}

const SECRET_TIMEOUT_MS = 20 * 60_000
const SETTLE_GRACE_MS = 30_000

const UNANSWERED: Record<Unanswered, string> = {
  declined: 'The user declined. Go on without it, or ask what to do instead.',
  timed_out: 'The user did not answer within 20 minutes. Call login with action "request_secret" again if you still need it.',
  cancelled: 'Cancelled before the user answered.',
}

function howTo({ id, kind }: Login) {
  return kind === 'website'
    ? `Fill it into the sign-in page with login { action: "fill", login: "${id}" }.`
    : `Pass it to a Shell command as an environment variable with its logins parameter, e.g. logins: { "API_TOKEN": "${id}" }, and never print it.`
}

function kept(login: Login, save: boolean) {
  return save
    ? `Saved as login ${login.id}.`
    : `Held as one-time login ${login.id}: it works for one use in the next ${onceLife / 60_000} minutes, then it is gone. It is not saved.`
}

function newLogin(name: string, site: string | undefined, answer: SecretAnswer) {
  if (site && 'username' in answer) return { kind: 'website' as const, name, site, username: answer.username, password: answer.password }
  if (!site && 'value' in answer) return { kind: 'key' as const, name, value: answer.value }
  throw new Error('The card sent the wrong kind of answer; call login with action "request_secret" again.')
}

function isChildAgent(deps: ToolDeps, id: string) {
  const agent = deps.agents()?.get(id)
  if (agent) return !isTopLevel(agent.role)
  return deps.sessions()?.open(id)?.kind === 'agent'
}

async function runRequestSecret(deps: ToolDeps, { title, reason, placeholder, site: given, once }: RequestSecretInput, context: ToolContext) {
  const { conversation, signal } = context
  if (isChildAgent(deps, conversation.id)) throw new Error('Only a thread or bot can request a secret from the user.')
  const site = given && siteOf(given)
  const id = Bun.randomUUIDv7()
  const asked: SecretRequest = { id, title, reason, ...(placeholder && { placeholder }), ...(site && { site }), ...(once && { once }) }
  conversation.append(secretEntry, asked)
  const done = context.wait({ kind: 'secret', call: context.call.id, title })
  deps.needs(conversation.id, `${title}: ${reason}`)
  const outcome = await deps.secrets.wait({ session: conversation.id, kind: 'secret', ...asked }, SECRET_TIMEOUT_MS, signal).finally(done)
  if (outcome.status !== 'answered') {
    conversation.append(answerEntry, { id, status: outcome.status } satisfies AskAnswer)
    return UNANSWERED[outcome.status]
  }
  const { save } = outcome.answer
  const entered = newLogin(title, site, outcome.answer)
  const login = save ? await deps.logins.add(entered, conversation) : deps.logins.hold(entered, conversation)
  conversation.append(answerEntry, { id, status: save ? 'saved' : 'held', login: login.id } satisfies AskAnswer)
  return `${kept(login, save)} ${howTo(login)}`
}

export { runRequestSecret, SECRET_TIMEOUT_MS, SETTLE_GRACE_MS }
