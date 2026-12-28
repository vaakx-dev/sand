export const promptOrigins = ['user', 'job', 'wake', 'review', 'agent', 'routine', 'print', 'cli', 'mcp', 'bot', 'resume'] as const

export type PromptOrigin = (typeof promptOrigins)[number]

export function isHumanOrigin(origin: PromptOrigin | undefined) {
  return origin === 'user' || origin === 'cli' || origin === 'print'
}

export interface Entry {
  id: string
  session: string
  parent: string | null
  at: number
  type: string
  data: unknown
  seq: number
  turn?: string
  clientRequestId?: string
  promptOrigin?: PromptOrigin
  slim?: boolean
}

export type AppendMeta = Partial<Pick<Entry, 'id' | 'at' | 'turn' | 'clientRequestId' | 'promptOrigin'>>
