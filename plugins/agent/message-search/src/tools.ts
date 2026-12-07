import type { McpGroup, McpTool, McpTools } from '@sand/mcp-server/contract'
import { joinDisposers } from '@sand/util'
import { z } from 'zod'
import { type ChatHits, conversationRoles, type Indexing, type MessageHit, messagesSearch, mostHits, queryLimit } from './contract'

const group: McpGroup = { name: 'message-search', label: 'Message search', summary: 'find words said in your threads and bots' }

const searchInput = z.object({
  query: z.string().trim().min(1).max(queryLimit).describe('Words said in the chat; the last one may be the start of a word'),
  role: z.enum(conversationRoles).optional().describe('Only chats with this role (default: all)'),
  chat: z.string().min(1).optional().describe('Only this thread or bot, by id'),
  before: z.iso.datetime({ offset: true }).optional().describe('Only messages said before this time, to page back from the oldest hit you got'),
  limit: z.number().int().min(1).max(mostHits).optional().describe('At most this many chats, or messages when you pick one chat (default 20)'),
})

const description = "Search what you and the user said in every thread and bot chat on this PC, not tool output. Use it to find where something was discussed or decided when you don't know which chat. Pick one chat to get all its matches."

const said = ({ role, at, excerpt }: MessageHit) => ({ role, at: new Date(at).toISOString(), excerpt: excerpt.text })

const shown = ({ role, chat, title, at, matches, hits }: ChatHits) => ({
  role,
  chat,
  title,
  at: new Date(at).toISOString(),
  matches,
  said: hits.map(said),
  ...(role === 'thread' && { link: `thread:${chat}` }),
})

const indexingNote = ({ done, total }: Indexing) =>
  `The index is still being built, ${Math.floor((done / total) * 100)}% done, so older messages may be missing; search again in a moment`

const searchTool = {
  name: 'message_search',
  description,
  input: searchInput,
  access: 'read',
  group: group.name,
  always: ['bot'],
  run: async ({ before, ...input }, { call }) => {
    const found = await call(messagesSearch, { ...input, ...(before && { before: Date.parse(before) }) })
    return { chats: found.chats.map(shown), ...(found.indexing && { indexing: indexingNote(found.indexing) }) }
  },
} satisfies McpTool<typeof searchInput>

const offerSearchTool = (found: McpTools) => joinDisposers(found.group(group), found.register(searchTool))

export { indexingNote, offerSearchTool }
