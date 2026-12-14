import type { ToolContext } from '@sand/tools/contract'
import { answerEntry, type AskAnswer, codeEntry, type CodeRequest } from '../contract'
import { type Saved, websiteOf } from '../service'
import type { Unanswered } from '../waits'
import { fillerOf, type ToolDeps } from './deps'
import { filledText } from './fill'

interface CodeInput {
  login: string
  prompt: string
  ref?: string
  computer?: string
}

type Enter = (code: string) => Promise<string>

const CODE_TIMEOUT_MS = 10 * 60_000

const UNANSWERED: Record<Unanswered, string> = {
  declined: 'The user declined to sign in. Go on without it, or ask what to do instead.',
  timed_out: 'The user did not answer within 10 minutes. Call login_code again if the page still asks.',
  cancelled: 'Cancelled before the user answered.',
}

async function askUser(deps: ToolDeps, entry: Saved, site: string, prompt: string, enter: Enter, context: ToolContext) {
  const { conversation, signal } = context
  const id = Bun.randomUUIDv7()
  const asked: CodeRequest = { id, login: entry.id, name: entry.name, site, prompt }
  conversation.append(codeEntry, asked)
  const done = context.wait({ kind: 'secret', call: context.call.id, title: `Sign in to ${entry.name}` })
  deps.needs(conversation.id, `Sign in to ${entry.name}: ${prompt}`)
  const outcome = await deps.codes.wait({ session: conversation.id, kind: 'code', ...asked }, CODE_TIMEOUT_MS, signal).finally(done)
  if (outcome.status !== 'answered') {
    conversation.append(answerEntry, { id, status: outcome.status, login: entry.id } satisfies AskAnswer)
    return UNANSWERED[outcome.status]
  }
  const { answer } = outcome
  conversation.append(answerEntry, { id, status: 'code' in answer ? 'filled' : 'approved', login: entry.id } satisfies AskAnswer)
  await deps.logins.record(entry, { conversation, action: 'code', site }, 'user')
  return 'code' in answer ? enter(answer.code) : 'The user approved the sign-in. Take a screenshot to see where the page went.'
}

async function runCode(deps: ToolDeps, { login, prompt, ref, computer }: CodeInput, context: ToolContext) {
  const entry = deps.logins.find(login)
  const site = websiteOf(entry)
  const fill = fillerOf(deps, computer)
  const enter: Enter = async code => {
    deps.logins.remember(code, entry.name)
    return filledText(await fill({ site, code, ...(ref && { ref }) }))
  }
  if (!entry.totp) return askUser(deps, entry, site, prompt, enter, context)
  return enter(await deps.logins.code(login, { conversation: context.conversation, action: 'code', site }))
}

export { CODE_TIMEOUT_MS, runCode }
