import type { Conversation } from '@sand/engine/contract'
import type { McpTool, McpTools } from '@sand/mcp-server/contract'
import type { Act, Tool, ToolContext } from '@sand/tools/contract'
import { z } from 'zod'
import { type PlanChange, planEdit, planLimit, planRead, planReplacement } from './contract'

type PlanInput = z.output<typeof planInput>

interface PlanActions {
  active(conversation: Conversation): boolean
  read(agent: string | undefined, context: ToolContext): Promise<string>
  write(change: PlanChange, context: ToolContext): Promise<void>
}

const DESCRIPTION = 'Read or update the Markdown plan of ongoing work, next steps, and blockers.'

const planInput = z.object({
  action: z.enum(['read', 'write']),
  agent: z.string().optional().describe('The agent id (default: you)'),
  edits: z.array(planReplacement(z)).min(1).optional().describe('Targeted replacements applied in order; all apply or none do'),
  text: z
    .string()
    .optional()
    .describe(`Full Markdown plan replacing the current one; at most ${planLimit.toLocaleString('en')} characters`),
})

function changeOf({ agent, edits, text }: PlanInput): PlanChange {
  if (edits && text !== undefined) throw new Error('Give edits or text, not both')
  if (edits) return { agent, edits }
  if (text !== undefined) return { agent, text }
  throw new Error('Give edits or text')
}

function actOf({ action }: PlanInput): Act {
  return action === 'read' ? { effect: 'read', summary: 'Read plan' } : { effect: 'write', summary: 'Write plan' }
}

const mcpPlanTool: McpTool<typeof planInput> = {
  name: 'plan',
  description: DESCRIPTION,
  input: planInput,
  access: 'operate',
  act: actOf,
  agents: [],
  async run(args, { call }) {
    if (args.action === 'read') return call(planRead, { agent: args.agent })
    await call(planEdit, changeOf(args))
    return 'Saved'
  },
}

function agentPlanTool({ active, read, write }: PlanActions): Tool<typeof planInput> {
  return {
    name: 'plan',
    description: DESCRIPTION,
    input: planInput,
    act: actOf,
    active,
    async run(args, context) {
      if (args.action === 'read') return read(args.agent, context)
      await write(changeOf(args), context)
      return 'Saved'
    },
  }
}

function offerPlanTools(found: McpTools) {
  return found.register(mcpPlanTool)
}

export { agentPlanTool, offerPlanTools }
