import type { Act, Tool } from '@sand/tools/contract'
import { z } from 'zod'
import { loginsToolGroup } from '../contract'
import { runCode } from './code'
import type { ToolDeps } from './deps'
import { runFill } from './fill'
import { runRequestSecret, SECRET_TIMEOUT_MS, SETTLE_GRACE_MS } from './secret'

const ACTIONS = ['fill', 'code', 'request_secret'] as const

type Action = (typeof ACTIONS)[number]

const ACTS: Record<Action, Act> = {
  fill: { effect: 'read', uses: 'login', summary: 'Fill a saved login into the browser' },
  code: { effect: 'read', uses: 'login', summary: 'Get past a two-step check with a saved login' },
  request_secret: { effect: 'read' },
}

const input = z.object({
  action: z.enum(ACTIONS).describe('fill, code or request_secret'),
  login: z.string().trim().min(1).optional().describe('Saved login id, for fill or code'),
  computer: z.string().trim().min(1).optional().describe('Browser id from computer list, for fill or code'),
  prompt: z.string().trim().min(1).max(300).optional().describe("What the page asks for, like 'Enter the code we texted to ••• 1234', for code"),
  ref: z.string().trim().min(1).optional().describe('Ref of the code field from computer elements, for code'),
  title: z.string().trim().min(1).max(100).optional().describe("Card title and saved login name, such as 'GitHub token', for request_secret"),
  reason: z.string().trim().min(1).max(1000).optional().describe('What the secret is for and where the user gets it, for request_secret'),
  placeholder: z.string().trim().min(1).max(100).optional().describe('Hint shown in the empty field, for request_secret'),
  site: z.string().trim().min(1).max(253).optional().describe('Website domain like bank.com for a website login, for request_secret'),
  once: z.boolean().optional().describe('True for a one-use code not saved; false to save as a login, for request_secret'),
})

function need<T>(value: T | undefined, field: string, action: Action): T {
  if (value === undefined) throw new Error(`${action} requires ${field}.`)
  return value
}

function loginTool(deps: ToolDeps): Tool<typeof input> {
  return {
    name: 'login',
    group: loginsToolGroup,
    description: 'Fill saved logins or two-step codes into a browser, or ask the user privately for a secret without seeing its value.',
    input,
    timeoutMs: SECRET_TIMEOUT_MS + SETTLE_GRACE_MS,
    act: ({ action }) => ACTS[action],
    run(given, context) {
      const { action } = given
      if (action === 'fill') return runFill(deps, { login: need(given.login, 'login', action), computer: given.computer }, context)
      if (action === 'code') {
        return runCode(
          deps,
          {
            login: need(given.login, 'login', action),
            prompt: need(given.prompt, 'prompt', action),
            ref: given.ref,
            computer: given.computer,
          },
          context,
        )
      }
      return runRequestSecret(
        deps,
        {
          title: need(given.title, 'title', action),
          reason: need(given.reason, 'reason', action),
          placeholder: given.placeholder,
          site: given.site,
          once: need(given.once, 'once', action),
        },
        context,
      )
    },
  }
}

export { loginTool }
