import { type Actor, type InputOf, request, schema, type } from '@sand/host-hub/contract'
import { service } from 'drydock'

const askStatuses = ['open', 'answered', 'escalated', 'expired'] as const

type AskStatus = (typeof askStatuses)[number]

interface Link {
  id: string
  trace: string
  hop: number
  asker: string
  sender: string
  target: string
  created: number
}

interface Ask extends Link {
  question: string
  context: string
  status: AskStatus
  expires: number
  answer?: string
}

const askTextLimit = 4_000

const askInput = schema(z =>
  z.object({
    to: z.string().describe('The target project agent id'),
    question: z.string().trim().min(1).max(askTextLimit).describe('What you need answered'),
    context: z.string().trim().max(askTextLimit).optional().describe('Context needed to answer'),
  }),
)

const replyInput = schema(z =>
  z.object({
    ask: z.string().describe('The ask id'),
    answer: z.string().trim().min(1).max(askTextLimit),
  }),
)

const projectAsk = request('project.ask', { input: askInput, output: type<Ask>(), callers: 'any' })
const projectReply = request('project.reply', { input: replyInput, output: type<Ask>(), callers: 'any' })

interface ProjectAsks {
  ask(input: InputOf<typeof projectAsk>, actor: Actor | undefined): Promise<Ask>
  reply(input: InputOf<typeof projectReply>, actor: Actor | undefined): Promise<Ask>
}

const projectAsks = service<ProjectAsks>('projectAsks')

export {
  askInput,
  askStatuses,
  askTextLimit,
  projectAsk,
  projectAsks,
  projectReply,
  replyInput,
  type Ask,
  type AskStatus,
  type Link,
  type ProjectAsks,
}
