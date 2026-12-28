import type { ToolSpec } from '@sand/accounts/contract'
import type { Message, Session } from '@sand/chats/contract'
import type { Conversation, SystemPrompt } from '@sand/engine/contract'
import { event, service } from 'drydock'
import { replaceIntro, roleFromSession, roleIntro, type RoleContext } from './roles'

type ReportRule = (text: string, source: string) => void

interface ContextBuilder {
  prepare(session: Session): Promise<SystemPrompt>
  system(session: Session, model: string): Promise<string>
  tools(session: Session, messages: Message[]): ToolSpec[]
}

const context = service<ContextBuilder>('context')
const promptSections = event<(sections: string[], conversation: Conversation, report?: ReportRule) => string[] | Promise<string[]>>('prompt.sections')
const promptBase = event<(parts: string[], session: Session) => string[] | Promise<string[]>>('prompt.base')

export { context, promptBase, promptSections, replaceIntro, roleFromSession, roleIntro, type ContextBuilder, type ReportRule, type RoleContext }
