import type { Conversation } from '@sand/engine/contract'
import type { Tool } from '@sand/tools/contract'
import type { Skill } from './contract'
import { z } from 'zod'
import { skillBlock } from './expand'

const input = z.object({ name: z.string().describe('Name of the skill to load') })

const loadingRule = 'Use the skill tool only when the full instructions are missing from context or outdated.'

export const skillsSection = (list: Skill[]) => `## Skills

Apply relevant skills before their tasks. Reuse skill instructions already in context across turns. ${loadingRule} A listing or summary alone is not the full skill.

${list.map(skill => `- ${skill.name}: ${skill.description}`).join('\n')}`

export const skillTool = (skillsOf: (conversation: Conversation) => Promise<Skill[]>): Tool<typeof input> => ({
  name: 'skill',
  description: `${loadingRule} Returns the instructions and their folder for resolving file references.`,
  input,
  effect: 'read',
  async run({ name }, { conversation }) {
    const list = await skillsOf(conversation)
    const skill = list.find(item => item.name === name)
    if (!skill) throw new Error(`Unknown skill "${name}". Available: ${list.map(item => item.name).join(', ')}`)
    return skillBlock(skill).text
  },
})
