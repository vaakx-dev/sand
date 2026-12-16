import { lengthError } from '@sand/util'
import type { Conversation } from '@sand/engine/contract'
import type { Tool, ToolContext } from '@sand/tools/contract'
import { isAbsolute, resolve } from 'node:path'
import { z } from 'zod'
import { type Entry, entryKinds } from './contract'
import type { Draft, Outcome, Saved } from './save'

interface Remembering {
  save(draft: Draft, file: string | undefined): Promise<Saved>
  drop(id: string): Promise<void>
  keep(id: string): Promise<void>
  search(query: string): Promise<Entry[]>
}

interface Places {
  active(conversation: Conversation): boolean
  open(context: ToolContext): Remembering
}

const ENTRY_LIMIT = 500
const TASK_LOCAL =
  /\b(?:(?:this|the current|current) (?:task|pr|pull request|thread|chat|conversation|turn|session|ticket|branch|screen|page)|for now|right now|just now|(?:for|just|only) today|today only|this time(?! (?:of|zone)))\b/i

const OUTCOME_WORDS: Record<Outcome, string> = {
  added: 'Saved',
  edited: 'Edited',
  reinforced: 'Already known; reinforced',
}

const searchDescription = 'Search lasting private memory entries by text.'

const writeDescription =
  'Save, edit, confirm, or drop lasting private memory that carries across conversations. Save only what changes future action and will still matter in a month (user preferences, taste calls, product/architecture decisions, recurring workflow rules, non-obvious environment gotchas). Never save chat history, closed discussions, task-local state, or facts a tool call can look up. Set ttl_days on postponed decisions or time-bound choices so they resurface for review. Drop or supersede entries as soon as they become stale or wrong.'

const searchInput = z.object({
  query: z.string().min(1).describe('Search terms'),
})

const writeInput = z.object({
  action: z
    .enum(['save', 'drop', 'keep'])
    .describe('save: add or edit an entry; drop: remove a stale or wrong entry; keep: confirm a candidate or stale entry is still true'),
  kind: z
    .enum(entryKinds)
    .optional()
    .describe('Entry kind for save: rule (recurring workflow/style rule or user preference), decision (product/architecture call), pointer (where something non-obvious lives), observation (durable environment gotcha or pattern)'),
  topic: z.string().max(40).optional().describe('Short 1-3 word label for save (max 40 chars)'),
  text: z
    .string()
    .max(ENTRY_LIMIT, { error: lengthError })
    .optional()
    .describe('Concise, durable statement that changes future action (max 500 chars); skip chat history, closed discussions, task-local state, and facts tools can look up'),
  id: z.string().optional().describe('An entry to edit with save, to drop, or to keep'),
  supersedes: z.string().optional().describe('An entry the saved one replaces'),
  ttl_days: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('Days until it needs checking again; set on postponed decisions or time-bound choices so they resurface instead of locking in old advice'),
  file: z.string().optional().describe('A file it describes; it goes stale when the file changes'),
})

type WriteInput = z.output<typeof writeInput>

function given<T>(value: T | undefined, field: string, action: string): T {
  if (value === undefined) throw new Error(`${action} needs ${field}`)
  return value
}

function lasting(text: string): string {
  if (TASK_LOCAL.test(text)) throw new Error('That reads as steering for the current task. Memory keeps only what holds across tasks; leave it out or say it in general terms.')
  return text
}

function lineOf(entry: Entry): string {
  return `- ${entry.topic}: ${entry.text} (${entry.kind}, ${entry.status}) ^${entry.id}`
}

function savedText({ entry, outcome, superseded, conflict }: Saved): string {
  return [
    `${OUTCOME_WORDS[outcome]} ^${entry.id} as ${entry.status}.`,
    superseded && `It replaces ^${superseded.id}: ${superseded.text}`,
    conflict && `It conflicts with ^${conflict.id}: ${conflict.text}. It stays a candidate until confirmed; to replace the old entry, save again with supersedes.`,
  ]
    .filter(Boolean)
    .join('\n')
}

function draftOf(args: WriteInput): Draft {
  return {
    ...(args.id && { id: args.id }),
    kind: given(args.kind, 'kind', 'save'),
    topic: lasting(given(args.topic, 'topic', 'save')),
    text: lasting(given(args.text, 'text', 'save')),
    ...(args.supersedes && { supersedes: args.supersedes }),
    ...(args.ttl_days && { ttlDays: args.ttl_days }),
  }
}

function fileOf(file: string | undefined, cwd: string): string | undefined {
  return file && (isAbsolute(file) ? file : resolve(cwd, file))
}

async function runWrite(memory: Remembering, args: WriteInput, cwd: string): Promise<string> {
  switch (args.action) {
    case 'save':
      return savedText(await memory.save(draftOf(args), fileOf(args.file, cwd)))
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

function memorySearchTool(places: Places): Tool<typeof searchInput> {
  return {
    name: 'memory_search',
    description: searchDescription,
    input: searchInput,
    effect: 'read',
    parallel: true,
    active: places.active,
    async run({ query }, context) {
      const found = await places.open(context).search(query)
      return found.length ? found.map(lineOf).join('\n') : `Nothing in memory matches ${query}.`
    },
  }
}

function memoryWriteTool(places: Places): Tool<typeof writeInput> {
  return {
    name: 'memory_write',
    description: writeDescription,
    input: writeInput,
    effect: 'write',
    active: places.active,
    run: (args, context) => runWrite(places.open(context), args, context.cwd),
  }
}

function memoryTools(places: Places): Tool[] {
  return [memorySearchTool(places), memoryWriteTool(places)]
}

export { type Remembering, memorySearchTool, memoryTools, memoryWriteTool }
