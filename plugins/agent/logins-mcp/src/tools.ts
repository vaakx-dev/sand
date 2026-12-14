import type { McpTools } from '@sand/mcp-server/contract'
import { joinDisposers } from '@sand/util'
import { loginAsksTool } from './asks'
import { GROUP } from './fields'
import { loginVaultTool } from './logins'
import { loginManagerTool } from './managers'

const offerLoginTools = (found: McpTools) =>
  joinDisposers(found.group(GROUP), found.register(loginVaultTool), found.register(loginAsksTool), found.register(loginManagerTool))

export { loginAsksTool, loginManagerTool, loginVaultTool, offerLoginTools }
