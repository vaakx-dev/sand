import type { InputOf } from '@sand/host-hub/contract'
import { askDecline, askWaiting, codeAnswer, secretSave } from '@sand/logins/contract'
import type { McpTool, McpToolContext } from '@sand/mcp-server/contract'
import { z } from 'zod'
import { GROUP, required, secretValue } from './fields'
import { waitingText } from './text'

type Secret = InputOf<typeof secretSave>
type Code = InputOf<typeof codeAnswer>
type AsksInput = z.output<typeof asksInput>

const ACTIONS = ['waiting', 'answer_secret', 'answer_code', 'decline'] as const

const asksInput = z.object({
  action: z.enum(ACTIONS).describe('Request operation: waiting, answer_secret, answer_code, or decline'),
  id: z.string().trim().min(1).optional().describe('Request id from waiting (for answer_secret, answer_code, decline)'),
  session: z.string().trim().min(1).optional().describe('Thread or bot id (for waiting, answer_secret, answer_code, decline)'),
  username: secretValue.optional().describe('Website login username (for answer_secret)'),
  password: secretValue.optional().describe('Website login password (for answer_secret)'),
  value: secretValue.optional().describe('Key or token value (for answer_secret)'),
  save: z.boolean().optional().describe('For answer_secret, true to save as a login or false for one-time use'),
  code: z.string().trim().min(1).max(64).optional().describe('For answer_code, the verification code'),
  approved: z.literal(true).optional().describe('For answer_code, true when approved on another device'),
})

function secretOf(input: AsksInput): Secret {
  const session = required(input.session, 'session')
  const id = required(input.id, 'id')
  const save = required(input.save, 'save')
  if (input.value) return { session, id, save, value: input.value }
  if (!input.username || !input.password) throw new Error('Give the value, or the username and password')
  return { session, id, save, username: input.username, password: input.password }
}

function codeOf(input: AsksInput): Code {
  const session = required(input.session, 'session')
  const id = required(input.id, 'id')
  if (input.code) return { session, id, code: input.code }
  if (!input.approved) throw new Error('Give the code, or approved: true')
  return { session, id, approved: input.approved }
}

async function runAsks(input: AsksInput, { call }: McpToolContext) {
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
  }
}

const loginAsksTool: McpTool<typeof asksInput> = {
  name: 'login_asks',
  description: 'Inspect and answer or decline waiting secret and verification code requests from threads.',
  input: asksInput,
  secret: ['username', 'password', 'value', 'code'],
  access: 'operate',
  act: ({ action }) => ({ effect: action === 'waiting' ? 'read' : 'run' }),
  group: GROUP.name,
  run: runAsks,
}

export { loginAsksTool }
