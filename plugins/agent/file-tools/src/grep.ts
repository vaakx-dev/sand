import type { Tool } from '@sand/tools/contract'
import { resolve } from 'node:path'
import { z } from 'zod'
import { timedOut, timeoutNote, withDeadline } from './search/deadline'
import { matches, outputs } from './search/matches'
import type { Ripgrep } from './search/ripgrep'

const limit = 200

const MAX_CONTEXT_LINES = 20

const input = z.object({
  pattern: z.string().describe('Regular expression'),
  literal: z.boolean().optional().describe('Match exact text instead of a regular expression'),
  path: z.string().optional().describe('File or directory to search (default: working directory)'),
  glob: z.string().optional().describe('Only search files matching this glob, e.g. "**/*.ts"'),
  output: z
    .enum(outputs)
    .optional()
    .describe('lines (default): matching lines with line numbers; files: only the names of files that match; count: matches per file'),
  context: z.number().int().min(0).optional().describe(`Lines before and after each match (max ${MAX_CONTEXT_LINES})`),
  ignore_case: z.boolean().optional(),
  include_ignored: z.boolean().optional().describe('Also search gitignored files and node_modules'),
})

export const grepTool = (ripgrep: Ripgrep): Tool<typeof input> => ({
  name: 'grep',
  description:
    'Search file contents with a regular expression or literal text. It already skips gitignored files, node_modules, .git and binary files, so there is no need to exclude them.',
  parallel: true,
  input,
  act: ({ pattern, path = '.' }) => ({ effect: 'read', paths: [path], summary: `Search ${path} for ${pattern}` }),
  needs: ['pc'],
  async run({ pattern, literal, path = '.', glob = '**/*', output = 'lines', context = 0, ignore_case, include_ignored }, { cwd, signal }) {
    const note = context > MAX_CONTEXT_LINES ? `Context reduced from ${context} to ${MAX_CONTEXT_LINES} lines.\n` : ''
    const found: string[] = []
    const query = {
      binary: await ripgrep(),
      pattern,
      root: resolve(cwd, path),
      glob,
      output,
      literal,
      context: Math.min(context, MAX_CONTEXT_LINES),
      ignoreCase: ignore_case,
      includeIgnored: include_ignored,
      signal: withDeadline(signal),
    }
    try {
      for await (const match of matches(query)) {
        found.push(match)
        if (found.length >= limit) return note + found.join('\n') + `\n… stopped at ${limit} lines`
      }
    } catch (error) {
      if (timedOut(error)) return note + [...found, timeoutNote].join('\n')
      if (!literal && error instanceof Error && /regex could not be compiled|regex parse error|PCRE2: error compiling/.test(error.message)) {
        const reason = /^error: (.+)$/m.exec(error.message)?.[1] ?? 'invalid pattern'
        throw new Error(`Invalid regex: ${reason}. Use literal: true for exact text or String.raw for regex backslashes in scripts.`)
      }
      throw error
    }
    return note + (found.length ? found.join('\n') : 'No matches')
  },
})
