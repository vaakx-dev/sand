import type { McpTool, McpToolContext, McpTools } from '@sand/mcp-server/contract'
import { joinDisposers } from '@sand/util'
import { runAskAction } from './asks'
import { GROUP, type LoginManageInput, loginManageInput, READ_ACTIONS } from './fields'
import { runLoginAction } from './logins'
import { runManagerAction } from './managers'

async function runLoginManage(input: LoginManageInput, context: McpToolContext) {
  const loginResult = await runLoginAction(input, context)
  if (loginResult !== undefined) return loginResult
  const managerResult = await runManagerAction(input, context)
  if (managerResult !== undefined) return managerResult
  return runAskAction(input, context)
}

const loginManageTool: McpTool<typeof loginManageInput> = {
  name: 'login_manage',
  description: 'Manage saved logins, password managers, and waiting secret or code requests.',
  input: loginManageInput,
  secret: ['username', 'password', 'totp', 'value', 'secret', 'code'],
  access: 'operate',
  act: ({ action }) => ({ effect: READ_ACTIONS.has(action) ? 'read' : 'run' }),
  group: GROUP.name,
  run: runLoginManage,
}

const offerLoginTools = (found: McpTools) => joinDisposers(found.group(GROUP), found.register(loginManageTool))

export { loginManageTool, offerLoginTools }
