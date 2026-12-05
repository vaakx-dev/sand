import type { Conversation } from '@sand/engine/contract'
import type { Tool, ToolContext } from '@sand/tools/contract'
import { isAbsolute, resolve } from 'node:path'
import { z } from 'zod'
import { type Entry, entryKinds } from './contract'
import type { Draft, Outcome, Saved } from './save'

interface Found {
  entry: Entry
  from?: string
}

interface Remembering {
  save(draft: Draft, file: string | undefined): Promise<Saved>
  drop(id: string): Promise<void>
  keep(id: string): Promise<void>
  search(query: string): Promise<Found[]>
}

interface Places {
  active(conversation: Conversation): boolean
  open(context: ToolContext): Remembering
}

const ENTRY_LIMIT = 500

const TASK_LOCAL =
  /\b(?:(?:this|the current|current) (?:task|pr|pull request|thread|chat|conversation|turn|session|ticket|branch|screen|page)|for now|right now|just now|(?:for|just|only) today|today only|this time(?! (?:of|zone)))\b/i

const OUTCOME_WORDS: Record<Outcome, string> = { added: 'Saved', edited: 'Edited', reinforced: 'Already known; reinforced', proposed: 'Proposed' }

const input = z.object({
  command: z.enum(['save', 'search', 'drop', 'keep']),
  kind: z.enum(entryKinds).optional(),
  topic: z.string().max(40).optional(),
  text: z.string().max(ENTRY_LIMIT).optional(),
  id: z.string().optional().describe('An entry to edit with save, to drop or to keep'),
  supersedes: z.string().optional().describe('An entry the saved one replaces'),
  ttl_days: z.number().int().positive().optional().describe('Days until it needs checking again'),
  file: z.string().optional().describe('A file it describes; it goes stale when the file changes'),
  query: z.string().optional(),
})

type Input = z.output<typeof input>

const description = `Your lasting memory, shown in your prompt as entries by topic. Without being asked, save what stays true across tasks: decisions (one per topic; a new one replaces the old), user preferences, invariants, pointers to where things live, recurring pitfalls. Never save task-local steering, like one-off feedback on the current task, screen or PR. Observations start as candidates and fade unless a later task saves them again. search finds entries the prompt leaves out. keep confirms a candidate in a memory you look after.`

const given = <T>(value: T | undefined, field: string, command: string) => {
  if (value === undefined) throw new Error(`${command} needs ${field}`)
  return value
}

const lasting = (text: string) => {
  if (TASK_LOCAL.test(text)) throw new Error('That reads as steering for the current task. Memory keeps only what holds across tasks; leave it out or say it in general terms.')
  return text
}

const lineOf = ({ entry, from }: Found) => `- ${entry.topic}: ${entry.text} (${[entry.kind, entry.status, from && `from ${from}`].filter(Boolean).join(', ')}) ^${entry.id}`

const savedText = ({ entry, outcome, superseded, conflict }: Saved) =>
  [
    `${OUTCOME_WORDS[outcome]} ^${entry.id} as ${entry.status}.`,
    outcome === 'proposed' && 'It waits for whoever looks after this memory to keep it.',
    superseded && `It replaces ^${superseded.id}: ${superseded.text}`,
    conflict && `It conflicts with ^${conflict.id}: ${conflict.text}. It stays a candidate until the user confirms it; to replace the old entry, save again with supersedes.`,
  ]
    .filter(Boolean)
    .join('\n')

const draftOf = (args: Input): Draft => ({
  ...(args.id && { id: args.id }),
  kind: given(args.kind, 'kind', 'save'),
  topic: lasting(given(args.topic, 'topic', 'save')),
  text: lasting(given(args.text, 'text', 'save')),
  ...(args.supersedes && { supersedes: args.supersedes }),
  ...(args.ttl_days && { ttlDays: args.ttl_days }),
})

const fileOf = (file: string | undefined, cwd: string) => file && (isAbsolute(file) ? file : resolve(cwd, file))

const run = async (memory: Remembering, args: Input, cwd: string) => {
  switch (args.command) {
    case 'save':
      return savedText(await memory.save(draftOf(args), fileOf(args.file, cwd)))
    case 'search': {
      const query = given(args.query, 'query', 'search')
      const found = await memory.search(query)
      return found.length ? found.map(lineOf).join('\n') : `Nothing in memory matches ${query}.`
    }
    case 'drop': {
      const id = given(args.id, 'id', 'drop')
      await memory.drop(id)
      return `Dropped ^${id}.`
    }
    case 'keep': {
      const id = given(args.id, 'id', 'keep')
      await memory.keep(id)
      return `Kept ^${id}.`
    }
  }
}

const memoryTool = (places: Places): Tool<typeof input> => ({
  name: 'memory',
  description,
  input,
  effect: 'write',
  active: places.active,
  run: (args, context) => run(places.open(context), args, context.cwd),
})

export { type Found, memoryTool, type Remembering }
