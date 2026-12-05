import type { Effort, Speed } from '@sand/accounts/contract'
import { type Actor, helloField, request, schema, type, wireEvent } from '@sand/host-hub/contract'
import type { WaitReason } from '@sand/turns-contract/contract'
import type { MenuAction } from '@sand/ui-shell/contract'
import { type Dispose, event, service } from 'drydock'
import type { z } from 'zod'

export const botColors = ['gold', 'sky', 'orange', 'green', 'red', 'grey'] as const

export type BotColor = (typeof botColors)[number]

export const freshColor = (taken: Pick<Bot, 'color'>[]): BotColor => {
  const uses = (color: BotColor) => taken.filter(bot => bot.color === color).length
  return botColors.reduce((best, color) => (uses(color) < uses(best) ? color : best))
}

export type Computer = 'none' | ChosenComputer

export type ChosenComputer = 'own' | 'this-pc' | `pc:${string}`

export const botCaps = ['turnsPerHour', 'turnsPerDay', 'tokensPerHour', 'tokensPerDay'] as const

export type BotCap = (typeof botCaps)[number]

export type BotCaps = Record<BotCap, number>

export interface Bot extends Record<BotCap, number | null> {
  id: string
  name: string
  initial: string
  color: BotColor
  computer: Computer
  projects: string[]
  paused: boolean
  budget: number | null
  folderId: string | null
  parent: string | null
  domain: string
  created: number
  updated: number
}

export type BotRank = 'bot' | 'project' | 'team'

export const botRank = ({ parent, projects }: Pick<Bot, 'parent' | 'projects'>): BotRank => {
  if (parent !== null) return 'team'
  return projects.length ? 'project' : 'bot'
}

export { messagePriority, messageProblem, seeProblem, threadProblem } from './access'

export interface BotSettings {
  model: string | null
  effort: Effort | null
  speed: Speed | null
}

export interface BotFolder {
  id: string
  name: string
  created: number
}

export type BotHold = 'paused' | 'limit'

export interface BotLimit {
  reason: string
  until: number
  stops: boolean
}

export type BotStatus = 'idle' | 'working' | 'waiting' | 'failed'

export interface LastLine {
  entry: string
  role: 'user' | 'assistant'
  text: string
  at: number
  gist?: string
}

export const gistEntry = 'bot-gist'

export interface GistEntry {
  entry: string
  text: string
}

export const botName = (bot: Pick<Bot, 'name'>) => bot.name || 'New bot'

export type Changer = { kind: 'user' } | { kind: 'agent' } | { kind: 'bot' | 'thread'; id: string; label: string }

export const changeEntry = 'bot-change'

export interface ChangeEntry {
  by: Changer
  before: Partial<Bot & BotSettings>
  after: BotPatch
}

export const jobStatuses = ['needs', 'on', 'paused'] as const

export type JobStatus = (typeof jobStatuses)[number]

export const runOutcomes = ['done', 'nothing', 'needs'] as const

export type RunOutcome = (typeof runOutcomes)[number]

export interface JobRun {
  entry: string
  at: number
  outcome: RunOutcome
  summary: string
}

export interface JobAsk {
  question: string
  entry: string
}

export interface Job {
  id: string
  bot: string
  title: string
  goal: string
  done: string
  paused: boolean
  status: JobStatus
  ask?: JobAsk
  runs: JobRun[]
  created: number
  updated: number
}

export const byStatus = (first: Pick<Job, 'status'>, second: Pick<Job, 'status'>) => jobStatuses.indexOf(first.status) - jobStatuses.indexOf(second.status)

export const runEntry = 'job-run'

export type QuestionTo = 'user' | 'lead'

export interface RunEntry {
  job: string
  title: string
  outcome: RunOutcome
  summary: string
  question?: string
  to?: 'lead'
}

export const morningEntry = 'job-morning'

export interface MorningLine {
  job: string
  title: string
  status: JobStatus
  text: string
  from?: MorningFrom
}

export interface MorningFrom {
  bot: string
  name: string
}

export interface MorningEntry {
  lines: MorningLine[]
}

export interface Morning extends MorningEntry {
  entry: string
  at: number
}

export interface BotSummary extends Bot, BotSettings {
  folder: string
  subagents: number[]
  background: number[]
  talked: number
  status: BotStatus
  waiting?: WaitReason['kind']
  spent: number
  spentOwn: number
  hold?: BotHold
  limit?: BotLimit
  last?: LastLine
  jobs: Job[]
  morning?: Morning
}

const computer = schema(z => z.union([z.enum(['own', 'this-pc']), z.templateLiteral(['pc:', z.string().min(1)])]))

export const projectIds = schema(z => z.array(z.string().min(1)).transform(ids => [...new Set(ids)]))

export const stopsWork = ({ hold, limit }: Pick<BotSummary, 'hold' | 'limit'>) => hold === 'paused' || limit?.stops === true

export const domainLimit = 300

const turnCap = schema(z => z.number().int().positive().max(100_000).nullable())

const tokenCap = schema(z => z.number().int().positive().max(1_000_000_000_000).nullable())

const botFields = schema(z => z.object({
  name: z.string().trim().min(1).max(60),
  initial: z.string().trim().min(1).max(2),
  color: z.enum(botColors),
  computer: computer(z),
  projects: projectIds(z),
  paused: z.boolean(),
  budget: z.number().positive().max(1_000_000).nullable(),
  parent: z.string().min(1).nullable(),
  domain: z.string().trim().max(domainLimit),
  turnsPerHour: turnCap(z),
  turnsPerDay: turnCap(z),
  tokensPerHour: tokenCap(z),
  tokensPerDay: tokenCap(z),
  model: z.string().trim().min(1).nullable(),
  effort: z.string().trim().min(1).nullable(),
  speed: z.enum(['normal', 'fast']).nullable(),
}))

export const newBot = schema(z => botFields(z).partial().extend({ id: z.uuid().optional() }))

export const botPatch = schema(z => botFields(z).partial())

export type NewBot = z.infer<ReturnType<typeof newBot>>

export type BotPatch = z.infer<ReturnType<typeof botPatch>>

export const jobTextLimit = 2_000

export const summaryLimit = 300

const jobFields = schema(z =>
  z.object({
    title: z.string().trim().min(1).max(60).describe('A short name the user sees, like "Morning inbox triage"'),
    goal: z.string().trim().min(1).max(jobTextLimit).describe('What the job is for, in a sentence'),
    done: z.string().trim().min(1).max(jobTextLimit).describe('What done right looks like, in a sentence'),
  }),
)

export const newJob = schema(z => jobFields(z).extend({ bot: z.string().optional().describe('The bot it belongs to (default: you, when you are a bot)') }))

export const jobPatch = schema(z => jobFields(z).partial().extend({ paused: z.boolean().optional().describe('Pause it, or resume it with false') }))

const runFields = schema(z =>
  z.object({
    job: z.string().describe('The job id'),
    outcome: z.enum(runOutcomes).describe('done when you did work, nothing when there was nothing to do, needs when the user has to decide'),
    summary: z.string().trim().max(summaryLimit).optional().describe('One line on what you did, like "Answered 3 emails, booked the dentist"; needed unless outcome is nothing'),
    question: z.string().trim().max(jobTextLimit).optional().describe('What the user has to decide, with what they need to know; only and always with outcome needs'),
  }),
)

export const runReport = schema(z =>
  runFields(z)
    .refine(({ outcome, summary }) => outcome === 'nothing' || Boolean(summary), { message: 'Say what you did in summary' })
    .refine(({ outcome, question }) => (outcome === 'needs') === Boolean(question), { message: 'Ask a question with outcome needs, and only then' }),
)

export type NewJob = z.infer<ReturnType<typeof newJob>>

export type JobPatch = z.infer<ReturnType<typeof jobPatch>>

export type RunReport = Omit<z.infer<ReturnType<typeof runReport>>, 'job'>

export interface Jobs {
  get(id: string): Job | undefined
  create(bot: string, spec: Omit<NewJob, 'bot'>): Job
  update(id: string, patch: JobPatch): Job
  remove(id: string): boolean
  report(id: string, report: RunReport, to: QuestionTo): Job
}

export interface BotFolders {
  list(): BotFolder[]
  create(name: string): BotFolder
  rename(id: string, name: string): BotFolder
  remove(id: string): boolean
}

export interface Bots {
  list(): BotSummary[]
  get(id: string): BotSummary | undefined
  acting(actor: Actor | undefined): BotSummary | undefined
  held(session: string): boolean
  billTurn(turn: string, payer: string): void
  guard(actor: Actor | undefined, bot: string): void
  create(spec: NewBot): BotSummary
  update(id: string, patch: BotPatch, by: Changer): BotSummary
  move(id: string, folder: string | null): BotSummary
  remove(id: string): Promise<boolean>
  folder(id: string): string
  jobs: Jobs
  folders: BotFolders
}

export const bots = service<Bots>('bots')

export const runPrompt = (job: Pick<Job, 'id' | 'title'>) => `This run is for your job “${job.title}” (job ${job.id}). When you finish, report it with job_report.`

export const checkJob = (found: Bots | undefined, job: string | undefined, bot: string) => {
  if (job && found?.jobs.get(job)?.bot !== bot) throw new Error(`No job ${job} for this bot`)
}

export const botRoute = 'bot'

export interface BotViews {
  open(bot: string, tab?: string): void
}

export const botViews = service<BotViews>('botViews')

export interface BotRoster {
  list(): BotSummary[] | undefined
  find(id: string): BotSummary | undefined
}

export const botRoster = service<BotRoster>('botRoster')

export interface BotProfileSection {
  id: string
  order?: number
  render(bot: string): HTMLElement
}

export interface BotProfile {
  section(section: BotProfileSection): Dispose
}

export const botProfile = service<BotProfile>('botProfile')

export interface BotAutomation {
  id: string
  icon: string
  title: string
  when: string
  detail?: string
  job?: string
  paused?: boolean
  error?: string
  actions(): MenuAction[]
}

export interface BotAutomationSource {
  id: string
  order?: number
  list(bot: string): BotAutomation[]
}

export interface BotAutomations {
  source(source: BotAutomationSource): Dispose
}

export const botAutomations = service<BotAutomations>('botAutomations')

export const botChange = event<(bot: BotSummary) => void>('bot.change')
export const botRemove = event<(id: string) => void>('bot.remove')
export const jobRemove = event<(job: Job) => void>('job.remove')
export const botFolderChange = event<(folder: BotFolder) => void>('bot.folder.change')
export const botFolderRemove = event<(id: string) => void>('bot.folder.remove')

export const botChangeWire = wireEvent<BotSummary>('bot.change')
export const botRemoveWire = wireEvent<string>('bot.remove')
export const botFolderChangeWire = wireEvent<BotFolder>('bot.folder.change')
export const botFolderRemoveWire = wireEvent<string>('bot.folder.remove')

export const helloBots = helloField<BotSummary[]>('bots')
export const helloBotFolders = helloField<BotFolder[]>('botFolders')

const one = schema(z => z.object({ bot: z.string() }))

export const botList = request('bot.list', { input: z => z.object({}), output: type<BotSummary[]>(), callers: 'any' })
export const botCreate = request('bot.create', { input: newBot, output: type<BotSummary>(), callers: 'any' })
export const botUpdate = request('bot.update', { input: z => z.object({ bot: z.string().optional(), patch: botPatch(z) }), output: type<BotSummary>(), callers: 'any' })
export const botDelete = request('bot.delete', { input: one, output: type<boolean>(), callers: 'any' })
export const botMove = request('bot.move', { input: z => one(z).extend({ folder: z.string().nullable() }), output: type<BotSummary>(), callers: 'any' })

const folderName = schema(z => z.string().trim().min(1).max(60))

export const botFolderCreate = request('bot.folder.create', { input: z => z.object({ name: folderName(z) }), output: type<BotFolder>(), callers: 'any' })
export const botFolderRename = request('bot.folder.rename', { input: z => z.object({ folder: z.string(), name: folderName(z) }), output: type<BotFolder>(), callers: 'any' })
export const botFolderDelete = request('bot.folder.delete', { input: z => z.object({ folder: z.string() }), output: type<boolean>(), callers: 'any' })

const oneJob = schema(z => z.object({ job: z.string().describe('The job id') }))

export const jobCreate = request('job.create', { input: newJob, output: type<Job>(), callers: 'any' })
export const jobUpdate = request('job.update', { input: z => oneJob(z).extend({ patch: jobPatch(z) }), output: type<Job>(), callers: 'any' })
export const jobDelete = request('job.delete', { input: oneJob, output: type<boolean>(), callers: 'any' })
export const jobReport = request('job.report', { input: runReport, output: type<Job>(), callers: 'any' })
