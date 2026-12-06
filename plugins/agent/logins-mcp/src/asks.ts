import type { InputOf } from '@sand/host-hub/contract'
import { askDecline, askWaiting, codeAnswer, secretSave } from '@sand/logins/contract'
import type { McpToolContext } from '@sand/mcp-server/contract'
import { type LoginManageInput, required } from './fields'
import { waitingText } from './text'

type Secret = InputOf<typeof secretSave>
type Code = InputOf<typeof codeAnswer>

function secretOf(input: LoginManageInput): Secret {
  const session = required(input.session, 'session')
  const id = required(input.id, 'id')
  const save = required(input.save, 'save')
  if (input.value) return { session, id, save, value: input.value }
  if (!input.username || !input.password) throw new Error('Give the value, or the username and password')
  return { session, id, save, username: input.username, password: input.password }
}

function codeOf(input: LoginManageInput): Code {
  const session = required(input.session, 'session')
  const id = required(input.id, 'id')
  if (input.code) return { session, id, code: input.code }
  if (!input.approved) throw new Error('Give the code, or approved: true')
  return { session, id, approved: input.approved }
}

async function runAskAction(input: LoginManageInput, { call }: McpToolContext) {
  switch (input.action) {
    case 'waiting':
      return waitingText(await call(askWaiting, { session: input.session }))
    case 'answer_secret':
      await call(secretSave, secretOf(input))
      return 'Answered'
    case 'answer_code':
      await call(codeAnswer, codeOf(input))
      return 'Answered'
    case 'decline': {
      const session = required(input.session, 'session')
      const id = required(input.id, 'id')
      await call(askDecline, { session, id })
      return 'Declined'
    }
    default:
      return undefined
  }
}

export { runAskAction }
