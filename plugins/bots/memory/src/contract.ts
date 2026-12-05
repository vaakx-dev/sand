import { request, type, wireEvent } from '@sand/host-hub/contract'
import { service } from 'drydock'

interface BotEpisode {
  date: string
  text: string
}

interface BotMemoryDoc {
  content: string
  etag: string
  episodes: BotEpisode[]
  lastDream?: number
}

interface BotMemoryWriteResult {
  etag: string
}

interface BotMemoryDreamResult {
  archived: number
}

interface BotMemoryChange {
  bot: string
}

interface BotMemory {
  read(bot: string): Promise<BotMemoryDoc>
  write(bot: string, content: string, etag?: string): Promise<BotMemoryWriteResult>
  appendEpisode(bot: string, entry: string, at?: Date): Promise<BotEpisode>
  dream(bot: string, signal?: AbortSignal): Promise<BotMemoryDreamResult>
}

const botMemory = service<BotMemory>('botMemory')

const botMemoryRead = request('bot-memory.read', {
  input: z => z.object({ bot: z.string() }),
  output: type<BotMemoryDoc>(),
})

const botMemoryWrite = request('bot-memory.write', {
  input: z => z.object({ bot: z.string(), content: z.string(), etag: z.string().optional() }),
  output: type<BotMemoryWriteResult>(),
})

const botMemoryDream = request('bot-memory.dream', {
  input: z => z.object({ bot: z.string() }),
  output: type<BotMemoryDreamResult>(),
})

const botMemoryChangeWire = wireEvent<BotMemoryChange>('bot-memory.change')

export {
  botMemory,
  botMemoryChangeWire,
  botMemoryDream,
  botMemoryRead,
  botMemoryWrite,
  type BotEpisode,
  type BotMemory,
  type BotMemoryChange,
  type BotMemoryDoc,
  type BotMemoryDreamResult,
  type BotMemoryWriteResult,
}
