import type { Conversation } from '@sand/engine/contract'
import { promptSections } from '@sand/prompt/contract'
import { briefTools } from '@sand/provider-threads/contract'
import type { Context } from 'drydock'
import type { Skill } from './contract'
import { skillsSection } from './tool'

export const describeForConversation = (ctx: Context, skillsOf: (conversation: Conversation) => Promise<Skill[]>) => {
  ctx.on(promptSections, async (sections, conversation) => {
    const list = await skillsOf(conversation)
    return list.length ? [...sections, skillsSection(list)] : sections
  })
  ctx.on(briefTools, async (tools, conversation) => {
    const list = await skillsOf(conversation)
    return list.length ? tools : tools.filter(spec => spec.name !== 'skill')
  })
}
