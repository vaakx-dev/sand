import type { Conversation } from '@sand/engine/contract'
import type { Tool, ToolContext, Tools } from '@sand/tools/contract'
import { joinDisposers } from '@sand/util'
import type { Dispose } from 'drydock'
import { z } from 'zod'
import type { BotMemory } from './contract'
import { PROMPT_EPISODE_DAYS } from './prompt'

const MAX_READ_DAYS = 30

const readInput = z.object({
  days: z.number().int().min(0).max(MAX_READ_DAYS).optional().describe('Number of recent episode days to include (default 2)'),
})

const writeInput = z.object({
  content: z.string().describe('Full Markdown content for MEMORY.md'),
})

const logInput = z.object({
  entry: z.string().trim().min(1).describe('Concise observation to record for today'),
})

const isBot = (conversation: Conversation) => conversation.owner === 'bot'

function callerBot(context: ToolContext): string {
  if (context.conversation.owner !== 'bot') {
    throw new Error('Only a bot can access bot memory')
  }
  return context.conversation.id
}

function formatReadOutput(content: string, episodes: { date: string; text: string }[]): string {
  const sections: string[] = []
  sections.push(content.trim() ? `## MEMORY.md\n\n${content.trim()}` : '## MEMORY.md\n\n(empty)')
  if (episodes.length) {
    const recent = episodes.map(episode => `### ${episode.date}\n${episode.text.trim()}`).join('\n\n')
    sections.push(`## Recent episodes\n\n${recent}`)
  }
  return sections.join('\n\n')
}

function registerBotMemoryTools(registry: Tools, memory: BotMemory): Dispose {
  const readTool: Tool<typeof readInput> = {
    name: 'bot_memory_read',
    description: 'Read your curated MEMORY.md and recent daily episode logs.',
    always: ['bot'],
    parallel: true,
    effect: 'read',
    active: isBot,
    input: readInput,
    async run(input, context) {
      const bot = callerBot(context)
      const doc = await memory.read(bot)
      const days = input.days ?? PROMPT_EPISODE_DAYS
      return formatReadOutput(doc.content, doc.episodes.slice(0, days))
    },
  }

  const writeTool: Tool<typeof writeInput> = {
    name: 'bot_memory_write',
    description: 'Replace your curated MEMORY.md with updated Markdown.',
    always: ['bot'],
    effect: 'write',
    active: isBot,
    input: writeInput,
    async run(input, context) {
      const bot = callerBot(context)
      const { etag } = await memory.write(bot, input.content)
      return `Saved MEMORY.md (etag ${etag.slice(0, 8)}).`
    },
  }

  const logTool: Tool<typeof logInput> = {
    name: 'bot_memory_log',
    description: "Append a timestamped observation to today's episodic log.",
    always: ['bot'],
    effect: 'write',
    active: isBot,
    input: logInput,
    async run(input, context) {
      const bot = callerBot(context)
      const episode = await memory.appendEpisode(bot, input.entry)
      return `Logged to episodes/${episode.date}.md.`
    },
  }

  return joinDisposers(registry.register(readTool), registry.register(writeTool), registry.register(logTool))
}

export { registerBotMemoryTools }
