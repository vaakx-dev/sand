import type { ToolContext } from '@sand/tools/contract'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { edit } from '../src/edit'

let cwd = ''

const run = (edits: { path: string; old_string: string; new_string: string; replace_all?: boolean }[]) => {
  const input = { edits }
  const context: ToolContext = {
    cwd,
    signal: new AbortController().signal,
    conversation: {
      id: 't1',
      cwd,
      append() {
        throw new Error('edit does not append')
      },
      path: () => [],
      entries: () => [],
    },
    call: { type: 'tool_call', id: 'c1', name: 'edit', input },
    turn: 'turn1',
    progress: () => {},
    wait: () => () => {}, messaged: new AbortController().signal,
  }
  return edit.run(input, context)
}

const text = (name: string) => readFile(join(cwd, name), 'utf8')

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'edit-'))
  await writeFile(join(cwd, 'a.ts'), 'one\ntwo\nthree\n')
  await writeFile(join(cwd, 'b.ts'), 'alpha\r\nbeta\r\n')
})

afterEach(() => rm(cwd, { recursive: true, force: true }))

test('applies changes across files in one call, in order within a file, keeping line endings', async () => {
  const result = await run([
    { path: 'a.ts', old_string: 'two', new_string: '2' },
    { path: 'b.ts', old_string: 'alpha\nbeta', new_string: 'A\nB' },
    { path: 'a.ts', old_string: '2\nthree', new_string: 'done' },
  ])
  expect(await text('a.ts')).toBe('one\ndone\n')
  expect(await text('b.ts')).toBe('A\r\nB\r\n')
  expect(result).toBe(['Replaced 1 occurrence in a.ts at line 2', 'Replaced 1 occurrence in b.ts at line 1', 'Replaced 1 occurrence in a.ts at line 2'].join('\n'))
})

test('changes no file when any change fails', async () => {
  await expect(
    run([
      { path: 'a.ts', old_string: 'one', new_string: '1' },
      { path: 'b.ts', old_string: 'missing', new_string: 'x' },
    ]),
  ).rejects.toThrow('edits[1]: old_string not found in b.ts. No files were changed.')
  expect(await text('a.ts')).toBe('one\ntwo\nthree\n')
})

test('shared paths and empty shorthand batches preserve ordered edits and reject ambiguous requests', async () => {
  const path = 'a.ts'
  const change = { old_string: 'one', new_string: 'first' }
  const single = { path, ...change, replace_all: true }
  const batch = edit.input.parse({ path, edits: [change, { path, old_string: 'first', new_string: 'one' }] })
  await run(batch.edits!)
  expect(await text(path)).toBe('one\ntwo\nthree\n')
  expect(edit.input.parse({ ...single, edits: [] })).toEqual(single)
  for (const item of [null, true, false, 1, [], {}, { ...change, path: 'b.ts' }, { ...change, path: null }]) {
    expect(edit.input.safeParse({ path, edits: [change, item] }).success).toBe(false)
  }
  for (const extra of [single, { old_string: 'one' }, { new_string: '' }, { replace_all: false }]) {
    expect(edit.input.safeParse({ path, edits: [change], ...extra }).success).toBe(false)
  }
  expect(edit.input.safeParse({ path, edits: [] }).success).toBe(false)
})

test('mismatches preview the staged file but never write it', async () => {
  const path = 'a.ts'
  await expect(run([
    { path, old_string: 'two', new_string: 'second' },
    { path: 'b.ts', old_string: 'beta', new_string: 'B' },
    { path, old_string: 'one\ntwo', new_string: 'both' },
  ])).rejects.toThrow(/edits\[2\].*not found.*earlier edit.*No files were changed.*1: one\n2: second/s)
  expect(await text(path)).toBe('one\ntwo\nthree\n')
  await expect(run([{ path, old_string: 'o', new_string: 'x' }])).rejects.toThrow(/edits\[0\].*replace_all: true.*1: one\n2: two/s)
})

test('keeps every byte outside the replaced text in any encoding, and refuses text the encoding cannot hold', async () => {
  const latin1 = (text: string) => Buffer.from(text, 'latin1')
  await writeFile(join(cwd, 'a.ts'), latin1('a \xB7 b\nold\n'))
  await writeFile(join(cwd, 'b.ts'), '\uFEFFold ·')
  await run([
    { path: 'a.ts', old_string: 'old', new_string: 'new' },
    { path: 'b.ts', old_string: 'old', new_string: 'new' },
  ])
  expect(await readFile(join(cwd, 'a.ts'))).toEqual(latin1('a \xB7 b\nnew\n'))
  expect(await readFile(join(cwd, 'b.ts'))).toEqual(Buffer.from('\uFEFFnew ·'))
  await expect(run([{ path: 'a.ts', old_string: 'new', new_string: '→' }])).rejects.toThrow('No files were changed')
  expect(await readFile(join(cwd, 'a.ts'))).toEqual(latin1('a \xB7 b\nnew\n'))
})

test('needs replace_all for text found more than once', async () => {
  await writeFile(join(cwd, 'a.ts'), 'x x')
  await expect(run([{ path: 'a.ts', old_string: 'x', new_string: 'y' }])).rejects.toThrow('old_string matches 2 times in a.ts')
  expect(await run([{ path: 'a.ts', old_string: 'x', new_string: 'y', replace_all: true }])).toBe('Replaced 2 occurrences in a.ts')
  expect(await text('a.ts')).toBe('y y')
})

test('accepts top-level single-edit parameters alongside edits array and keeps an object JSON schema', async () => {
  const single = edit.input.parse({ path: 'a.ts', old_string: 'two', new_string: '2' })
  const context: ToolContext = {
    cwd,
    signal: new AbortController().signal,
    messaged: new AbortController().signal,
    conversation: {
      id: 't1',
      cwd,
      append() {
        throw new Error('edit does not append')
      },
      path: () => [],
      entries: () => [],
    },
    call: { type: 'tool_call', id: 'c2', name: 'edit', input: single },
    turn: 'turn1',
    progress: () => {},
    wait: () => () => {},
  }
  expect(edit.act?.(single, context.conversation)).toEqual({ effect: 'write', paths: ['a.ts'], summary: 'Edit a.ts' })
  expect(await edit.run(single, context)).toBe('Replaced 1 occurrence in a.ts at line 2')
  expect(await text('a.ts')).toBe('one\n2\nthree\n')

  const invalid = edit.input.safeParse({ path: 'a.ts', old_string: 'one' })
  expect(invalid.success).toBe(false)

  const schema = z.toJSONSchema(edit.input, { io: 'input' })
  expect(schema.type).toBe('object')
})
