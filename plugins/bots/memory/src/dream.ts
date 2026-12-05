import type { Ask } from '@sand/ask/contract'
import type { BotEpisode } from './contract'

interface DistillInput {
  bot: string
  current: string
  episodes: BotEpisode[]
  signal?: AbortSignal
}

type Distiller = (input: DistillInput) => Promise<string>

const DREAM_SYSTEM = `You consolidate a bot's daily episodic logs into its curated long-term MEMORY.md.
Keep lasting facts, preferences, decisions, and recurring lessons. Drop transient noise and resolved one-offs.
Preserve existing Markdown structure and headings when they still fit. Return only the updated MEMORY.md content.`

function episodeBullets(episodes: BotEpisode[]): string[] {
  const bullets: string[] = []
  for (const episode of [...episodes].reverse()) {
    for (const raw of episode.text.split(/\r?\n/)) {
      const line = raw.trim()
      if (!line) continue
      const stripped = line.replace(/^-\s+\d{2}:\d{2}\s+/, '').replace(/^-\s+/, '').trim()
      if (stripped) bullets.push(stripped)
    }
  }
  return bullets
}

function mergeEpisodes(current: string, episodes: BotEpisode[]): string {
  const existing = current.trimEnd()
  const known = new Set(
    existing
      .split(/\r?\n/)
      .map(line => line.replace(/^-\s+/, '').trim().toLowerCase())
      .filter(Boolean),
  )
  const fresh: string[] = []
  for (const bullet of episodeBullets(episodes)) {
    const key = bullet.toLowerCase()
    if (known.has(key)) continue
    known.add(key)
    fresh.push(`- ${bullet}`)
  }
  if (!fresh.length) return current
  const block = fresh.join('\n')
  return existing ? `${existing}\n${block}\n` : `${block}\n`
}

function dreamPrompt(current: string, episodes: BotEpisode[]): string {
  const log = [...episodes]
    .reverse()
    .map(episode => `## ${episode.date}\n${episode.text.trim()}`)
    .join('\n\n')
  const base = current.trim() || '(empty)'
  return `Current MEMORY.md:\n\n${base}\n\nNew episodes to consolidate:\n\n${log}`
}

function createDistiller(ask: () => Ask | undefined): Distiller {
  return async ({ bot, current, episodes, signal }) => {
    const service = ask()
    if (!service) return mergeEpisodes(current, episodes)
    try {
      const reply = await service.text({
        use: 'text',
        system: DREAM_SYSTEM,
        prompt: dreamPrompt(current, episodes),
        session: bot,
        signal,
      })
      const trimmed = reply.trim()
      return trimmed ? `${trimmed}\n` : mergeEpisodes(current, episodes)
    } catch {
      return mergeEpisodes(current, episodes)
    }
  }
}

export { createDistiller, mergeEpisodes, type Distiller, type DistillInput }
