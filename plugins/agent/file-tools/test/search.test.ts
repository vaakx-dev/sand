import type { Tool, ToolContext } from '@sand/tools/contract'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { z } from 'zod'
import { globTool } from '../src/glob'
import { grepTool } from '../src/grep'
import { readTool } from '../src/read'
import { ownRipgrep } from '../src/search/ripgrep'

const appRoot = join(import.meta.dir, '..', '..', '..', '..')
const ripgrep = ownRipgrep(appRoot)
const grep = grepTool(ripgrep)
const glob = globTool(ripgrep)

let cwd = ''

const run = <Input extends z.ZodType>(tool: Tool<Input>, input: z.infer<Input>) => {
  const context: ToolContext = {
    cwd,
    signal: new AbortController().signal,
    conversation: {
      id: 't1',
      cwd,
      append() {
        throw new Error('search does not append')
      },
      path: () => [],
      entries: () => [],
    },
    call: { type: 'tool_call', id: 'c1', name: tool.name, input },
    turn: 'turn1',
    progress: () => {},
    wait: () => () => {}, messaged: new AbortController().signal,
  }
  return tool.run(input, context)
}

beforeAll(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'sand-search-'))
  await mkdir(join(cwd, 'src'))
  await writeFile(join(cwd, 'src', 'main.ts'), 'const greeting = "hello"\n')
  await mkdir(join(cwd, 'notes'))
  await writeFile(join(cwd, 'notes', 'words.txt'), 'alpha\nbeta\ngamma\ndelta\n')
})

afterAll(() => rm(cwd, { recursive: true, force: true }))

test('search and glob run the ripgrep that comes with sand, not one on PATH', async () => {
  expect(await ripgrep()).toStartWith(join(appRoot, 'ripgrep'))
  expect(await run(grep, { pattern: 'greet' })).toBe('src/main.ts:1: const greeting = "hello"')
  expect(await run(grep, { pattern: 'hello', path: 'src/main.ts' })).toBe('main.ts:1: const greeting = "hello"')
  expect(await run(glob, { pattern: '**/*.ts' })).toBe('src/main.ts')
})

test('without sand\'s ripgrep, search and glob say it is missing', async () => {
  const missing = ownRipgrep(cwd)
  await expect(run(grepTool(missing), { pattern: 'x' })).rejects.toThrow("Sand's ripgrep is missing")
  await expect(run(globTool(missing), { pattern: '**/*' })).rejects.toThrow("Sand's ripgrep is missing")
})

test('search shows context lines, matching files or counts per file', async () => {
  expect(await run(grep, { pattern: 'gamma', context: 1 })).toBe(['notes/words.txt:2- beta', 'notes/words.txt:3: gamma', 'notes/words.txt:4- delta'].join('\n'))
  const files = await run(grep, { pattern: 'l', output: 'files' })
  expect(typeof files === 'string' && files.split('\n').sort()).toEqual(['notes/words.txt', 'src/main.ts'])
  expect(await run(grep, { pattern: 'a$', path: 'notes', output: 'count' })).toBe('words.txt: 4')
})

test('literal search keeps regex punctuation and reports clamped context', async () => {
  const path = 'notes/sample.txt'
  await writeFile(join(cwd, path), 'before\n'.repeat(21) + '[sample]\n' + 'after\n'.repeat(21))
  const query = { pattern: '[sample', path }
  await expect(run(grep, query)).rejects.toThrow(/unclosed character class.*literal: true/)
  const result = String(await run(grep, grep.input.parse({ ...query, literal: true, context: 25 })))
  expect(result.split('\n')).toHaveLength(42)
  expect(result).toStartWith('Context reduced from 25 to 20 lines.\nsample.txt:2- before')
  expect(result).toContain('sample.txt:22: [sample]')
  expect(result).toEndWith('sample.txt:42- after')
})

test('read lists a folder, marking subfolders with a slash', async () => {
  const read = readTool(() => ({ isMedia: () => false, isVideo: () => false, fromFile: () => Promise.reject(), fromBytes: () => Promise.reject(), readVideo: () => Promise.reject() }))
  expect(await run(read, { path: '.' })).toBe('notes/\nsrc/')
  expect(await run(read, { path: 'src' })).toBe('main.ts')
})

test('read stops at a line before 40,000 characters and says which offset reads on', async () => {
  const read = readTool(() => ({ isMedia: () => false, isVideo: () => false, fromFile: () => Promise.reject(), fromBytes: () => Promise.reject(), readVideo: () => Promise.reject() }))
  const folder = await mkdtemp(join(tmpdir(), 'sand-read-'))
  const long = join(folder, 'long.txt')
  const line = 'x'.repeat(1990)
  await writeFile(long, Array.from({ length: 30 }, () => line).join('\n'))
  const numbered = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => `${String(from + index).padStart(6)}\t${line}`).join('\n')

  expect(await run(read, { path: long })).toBe(`${numbered(1, 20)}\n… 10 more lines; read on with offset 21`)
  expect(await run(read, { path: long, offset: 21 })).toBe(numbered(21, 30))
  expect(await run(read, { path: 'notes/words.txt', limit: 2 })).toBe('     1\talpha\n     2\tbeta\n… 3 more lines; read on with offset 3')
  await rm(folder, { recursive: true, force: true })
})

test('search and glob in a missing folder name the folder', async () => {
  const missing = join(cwd, 'gone', 'deeper')
  await expect(run(grep, { pattern: 'x', path: missing })).rejects.toThrow(`No such folder: ${missing}`)
  await expect(run(glob, { pattern: '**/*', path: missing })).rejects.toThrow(`No such folder: ${missing}`)
})
