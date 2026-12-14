import type { Tool } from '@sand/tools/contract'
import { z } from 'zod'
import { loginsToolGroup } from '../contract'
import { CODE_TIMEOUT_MS, runCode } from './code'
import type { ToolDeps } from './deps'
import { runFill } from './fill'
import { runRequestSecret, SECRET_TIMEOUT_MS, SETTLE_GRACE_MS } from './secret'

const loginId = z.string().trim().min(1).describe('Saved login id')
const computerId = z.string().trim().min(1).optional().describe('Browser id from computer list')

const fillInput = z.object({
  login: loginId,
  computer: computerId,
})

const codeInput = z.object({
  login: loginId,
  prompt: z.string().trim().min(1).max(300).describe("What the page asks for, like 'Enter the code we texted to ••• 1234'"),
  ref: z.string().trim().min(1).optional().describe('Ref of the code field from computer elements'),
  computer: computerId,
})

const requestSecretInput = z.object({
  title: z.string().trim().min(1).max(100).describe("Card title and saved login name, such as 'GitHub token'"),
  reason: z.string().trim().min(1).max(1000).describe('What the secret is for and where the user gets it'),
  placeholder: z.string().trim().min(1).max(100).optional().describe('Hint shown in the empty field'),
  site: z.string().trim().min(1).max(253).optional().describe('Website domain like bank.com for a website login'),
  once: z.boolean().describe('True for a one-use code not saved; false to save as a login'),
})

const defineTool = <S extends z.ZodType>(tool: Tool<S>): Tool => tool

function loginTools(deps: ToolDeps): Tool[] {
  return [
    defineTool({
      name: 'login_fill',
      group: loginsToolGroup,
      description: 'Fill a saved website login into the browser without seeing its password.',
      input: fillInput,
      act: () => ({ effect: 'read', uses: 'login', summary: 'Fill a saved login into the browser' }),
      run: (given, context) => runFill(deps, given, context),
    }),
    defineTool({
      name: 'login_code',
      group: loginsToolGroup,
      description: 'Fill or request a two-step sign-in code for a saved website login without seeing it.',
      input: codeInput,
      timeoutMs: CODE_TIMEOUT_MS + SETTLE_GRACE_MS,
      act: () => ({ effect: 'read', uses: 'login', summary: 'Get past a two-step check with a saved login' }),
      run: (given, context) => runCode(deps, given, context),
    }),
    defineTool({
      name: 'login_request_secret',
      group: loginsToolGroup,
      description: 'Ask the user privately for a secret or login without seeing its value.',
      input: requestSecretInput,
      timeoutMs: SECRET_TIMEOUT_MS + SETTLE_GRACE_MS,
      effect: 'read',
      run: (given, context) => runRequestSecret(deps, given, context),
    }),
  ]
}

export { loginTools }
