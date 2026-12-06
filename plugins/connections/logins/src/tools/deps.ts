import type { Agents } from '@sand/agents/contract'
import type { Sessions } from '@sand/chats/contract'
import type { Computers } from '@sand/computers/contract'
import type { ConversationRef } from '@sand/engine/contract'
import type { LoginsRuntime } from '../service'
import type { CodeAnswer, SecretAnswer, Waits } from '../waits'

interface ToolDeps {
  logins: LoginsRuntime
  agents(): Agents | undefined
  sessions(): Sessions | undefined
  computers(): Computers | undefined
  secrets: Waits<SecretAnswer>
  codes: Waits<CodeAnswer>
  needs(conversation: ConversationRef, text: string): void
}

function fillerOf({ computers }: ToolDeps, id: string | undefined) {
  const found = computers()
  const chosen = id ?? found?.list().find(info => info.kind === 'browser')?.id
  const computer = chosen === undefined ? undefined : found?.get(chosen)
  const fill = computer?.fill?.bind(computer)
  if (!fill) throw new Error(chosen ? `${chosen} can't fill in logins: name a browser from computer list.` : 'No browser is available to fill the login into.')
  return fill
}

export { fillerOf }
export type { ToolDeps }
