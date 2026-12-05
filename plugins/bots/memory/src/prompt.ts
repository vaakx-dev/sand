import type { ConversationRef } from '@sand/engine/contract'
import { clip } from '@sand/util'
import type { BotEpisode, BotMemory, BotMemoryDoc } from './contract'

const PROMPT_EPISODE_DAYS = 2
const MAX_PROMPT_MEMORY_CHARS = 12_000
const MAX_PROMPT_EPISODE_CHARS = 4_000

function formatEpisodes(episodes: BotEpisode[], days: number): string {
  const recent = episodes.slice(0, days)
  if (!recent.length) return ''
  const body = recent.map(episode => `#### ${episode.date}\n${episode.text.trim()}`).join('\n\n')
  return clip(body, MAX_PROMPT_EPISODE_CHARS)
}

function formatPrompt(doc: BotMemoryDoc): string | undefined {
  const core = clip(doc.content.trim(), MAX_PROMPT_MEMORY_CHARS)
  const episodes = formatEpisodes(doc.episodes, PROMPT_EPISODE_DAYS)
  if (!core && !episodes) return undefined
  const parts = ['## Your memory']
  if (core) parts.push(core)
  if (episodes) parts.push(`### Recent episodes\n\n${episodes}`)
  return parts.join('\n\n')
}

function fingerprint(doc: BotMemoryDoc): string {
  const tail = doc.episodes
    .slice(0, PROMPT_EPISODE_DAYS)
    .map(episode => `${episode.date}:${episode.text.length}`)
    .join(',')
  return `${doc.etag}|${tail}`
}

function createBrief(memory: BotMemory) {
  const seen = new Map<string, string>()

  async function section(conversation: ConversationRef): Promise<string | undefined> {
    if (conversation.owner !== 'bot') return undefined
    let doc: BotMemoryDoc
    try {
      doc = await memory.read(conversation.id)
    } catch {
      return undefined
    }
    seen.set(conversation.id, fingerprint(doc))
    return formatPrompt(doc)
  }

  async function stale(conversation: ConversationRef): Promise<boolean> {
    if (conversation.owner !== 'bot') return false
    const previous = seen.get(conversation.id)
    if (previous === undefined) return false
    try {
      const doc = await memory.read(conversation.id)
      return fingerprint(doc) !== previous
    } catch {
      return false
    }
  }

  function forget(bot: string): void {
    seen.delete(bot)
  }

  return { section, stale, forget }
}

export { createBrief, formatEpisodes, formatPrompt, PROMPT_EPISODE_DAYS }
