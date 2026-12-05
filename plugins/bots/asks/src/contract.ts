import { request, schema, type } from '@sand/host-hub/contract'

export const askStatuses = ['open', 'answered', 'escalated', 'expired'] as const

export type AskStatus = (typeof askStatuses)[number]

export interface Link {
  id: string
  trace: string
  hop: number
  asker: string
  sender: string
  target: string
  created: number
}

export interface Ask extends Link {
  question: string
  context: string
  status: AskStatus
  expires: number
  answer?: string
}

export const askTextLimit = 4_000

export const askInput = schema(z =>
  z.object({
    to: z.string().describe('The bot id'),
    question: z.string().trim().min(1).max(askTextLimit).describe('What you need answered'),
    context: z.string().trim().max(askTextLimit).optional().describe('What it needs to know to answer'),
  }),
)

export const replyInput = schema(z =>
  z.object({
    ask: z.string().describe('The ask id'),
    answer: z.string().trim().min(1).max(askTextLimit),
  }),
)

export const botAsk = request('bot.ask', { input: askInput, output: type<Ask>(), callers: 'any' })
export const botReply = request('bot.reply', { input: replyInput, output: type<Ask>(), callers: 'any' })
