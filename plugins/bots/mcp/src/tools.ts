import { filesInput, promptWithFiles } from '@sand/attachments/contract'
import { askInput, botAsk, botReply, replyInput } from '@sand/bot-asks/contract'
import { botCreate, botDelete, botList, botUpdate, domainLimit } from '@sand/bots/contract'
import type { McpGroup, McpTool, McpTools } from '@sand/mcp-server/contract'
import { sentText, stateText, threadSend, threadStop, waitThread } from '@sand/orchestrator/contract'
import { joinDisposers, timestamp } from '@sand/util'
import { z } from 'zod'
import { botLine, botsText } from './text'

const group: McpGroup = { name: 'bots', label: 'Bots', summary: "list, make and delete the user's bots, hand one a task or ask it a question, stop its turn and change its name, projects or limits" }

const waitSeconds = 300
const mostWaitSeconds = 3600

const bot = z.string().describe('The bot id')

const sendInput = z.object({
  bot,
  prompt: z.string().min(1).describe('The task or question, with what the bot needs to know'),
  files: filesInput(z),
  timeoutSeconds: z.number().int().min(0).max(mostWaitSeconds).optional().describe(`Outside sand only: stop waiting after this long (default ${waitSeconds}) and get the turn as a handle; the bot keeps working`),
  clientRequestId: z.string().min(1).optional().describe('Any unique string; calling again with the same id returns the first result instead of asking twice'),
})

const listInput = z.object({})

const self = z.string().optional().describe('The bot id (default: you, when you are a bot)')

const cap = (per: string) => z.number().int().positive().nullable().optional().describe(`Most ${per}, its agents and Team Leads included; null for the default`)

const profile = z.object({
  name: z.string().min(1).max(60).optional().describe('Its name'),
  projects: z.array(z.string().min(1)).optional().describe('Every project it manages, from project_list, replacing any it has; [] for none'),
  budget: z.number().positive().max(1_000_000).nullable().optional().describe('Its spend limit per calendar month in US dollars, its agents and Team Leads included, or null for none'),
  turnsPerHour: cap('turns an hour'),
  turnsPerDay: cap('turns a day'),
  tokensPerHour: cap('tokens an hour'),
  tokensPerDay: cap('tokens a day'),
  parent: z.string().min(1).nullable().optional().describe('Its Project Lead, which makes it a Team Lead; null for none (default when making one: you, when you are a Project Lead)'),
  domain: z.string().max(domainLimit).optional().describe('What it is responsible for, in a sentence'),
  model: z.string().min(1).nullable().optional().describe('A model id or name; null for the default'),
  effort: z.string().min(1).nullable().optional().describe('Its reasoning effort; null for the default'),
  speed: z.enum(['normal', 'fast']).nullable().optional().describe('fast for fast mode; null for the default'),
})

const createInput = profile

const updateInput = profile.extend({ bot: self, paused: z.boolean().optional().describe('Pause it, or resume it with false') })

const oneInput = z.object({ bot })

const botAskInput = askInput(z)

const botReplyInput = replyInput(z)

export const botTools: McpTool[] = [
  {
    name: 'bot_list',
    description: "List the user's bots with their jobs, state, projects, monthly spend limit and spend this month",
    input: listInput,
    access: 'read',
    group: group.name,
    run: async (_, { call }) => botsText(await call(botList, {})),
  } satisfies McpTool<typeof listInput>,
  {
    name: 'bot_send',
    description: "Send one of the user's bots a message or task. From sand's threads and bots it returns at once and no reply comes back: use bot_ask to get an answer. From outside sand it waits for the reply",
    input: sendInput,
    access: 'operate',
    group: group.name,
    async run({ bot, prompt, files, timeoutSeconds = waitSeconds, clientRequestId = Bun.randomUUIDv7() }, { call, signal, here, actor }) {
      const sent = await call(threadSend, { session: bot, prompt: await promptWithFiles(call, prompt, files, here), origin: 'mcp', clientRequestId })
      if (actor) return sentText(sent, 'bot')
      return stateText(await waitThread(call, bot, 'end', { deadline: Date.now() + timeoutSeconds * 1000, signal }), 'bot')
    },
  } satisfies McpTool<typeof sendInput>,
  {
    name: 'bot_ask',
    description: 'Ask another bot a question. Returns at once with an ask id; the answer comes later as a task-notification',
    input: botAskInput,
    access: 'operate',
    group: group.name,
    async run(input, { call }) {
      const ask = await call(botAsk, input)
      return `Asked bot ${ask.target}: ask ${ask.id}, open until ${timestamp(ask.expires)}.`
    },
  } satisfies McpTool<typeof botAskInput>,
  {
    name: 'bot_reply',
    description: 'Answer an ask another bot sent you',
    input: botReplyInput,
    access: 'operate',
    group: group.name,
    run: async (input, { call }) => `Answered ask ${(await call(botReply, input)).id}.`,
  } satisfies McpTool<typeof botReplyInput>,
  {
    name: 'bot_create',
    description: 'Make a new bot. Give it work with job_create.',
    input: createInput,
    access: 'operate',
    group: group.name,
    run: async (input, { call }) => `Made bot ${botLine(await call(botCreate, input))}`,
  } satisfies McpTool<typeof createInput>,
  {
    name: 'bot_delete',
    description: 'Delete a bot for good, with its chat, memory, plan and everything it set to run. Deleting a Project Lead deletes its Team Leads too',
    input: oneInput,
    access: 'operate',
    group: group.name,
    run: async ({ bot }, { call }) => ((await call(botDelete, { bot })) ? `Deleted bot ${bot}.` : `No bot ${bot}.`),
  } satisfies McpTool<typeof oneInput>,
  {
    name: 'bot_interrupt',
    description: "Stop a bot's running turn. Its background commands keep running",
    input: oneInput,
    access: 'operate',
    group: group.name,
    run: async ({ bot }, { call }) => ((await call(threadStop, { session: bot })) ? `Stopped bot ${bot}'s turn.` : `Bot ${bot} had no running turn.`),
  } satisfies McpTool<typeof oneInput>,
  {
    name: 'bot_update',
    description:
      "Rename a bot, set its projects, team, model or monthly spend limit, or pause it. A paused bot, or one at its API spend limit, starts no turns; subscription usage doesn't count. Pausing a Project Lead holds its Team Leads too. A bot leaves out bot to update itself.",
    input: updateInput,
    access: 'operate',
    group: group.name,
    always: ['bot'],
    run: async ({ bot, ...patch }, { call }) => `Updated bot ${botLine(await call(botUpdate, { bot, patch }))}`,
  } satisfies McpTool<typeof updateInput>,
]

export const offerBotTools = (found: McpTools) => joinDisposers(found.group(group), ...botTools.map(tool => found.register(tool)))
