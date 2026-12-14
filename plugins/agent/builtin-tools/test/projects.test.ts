import { startSand, type Sand } from '@sand/harness'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { folderTool } from '../src/projects/tools'

let sand: Sand

beforeAll(async () => {
  sand = await startSand([{ id: 'fake', models: ['m'], replies: [] }], {
    plugins: ['core/folders', 'agent/mcp-server', 'agent/builtin-tools'],
  })
})

afterAll(() => sand.stop())

function run(input: Record<string, unknown>) {
  return folderTool.run(folderTool.input.parse(input), { call: sand.ask, here: sand.home })
}

test('folder tool lists, adds, and removes saved folders', async () => {
  expect(await run({ action: 'list' })).toBe('No saved folders.')

  const target = join(sand.home, 'workspace')
  mkdirSync(target, { recursive: true })

  const added = String(await run({ action: 'add', folder: target, name: 'Workspace' }))
  const [, id = ''] = /^Added folder (\S+) "Workspace":/.exec(added) ?? []
  expect(id).toBeTruthy()
  expect(added).toContain(target)

  const listed = String(await run({ action: 'list' }))
  expect(listed).toContain(`- ${id} "Workspace": in ${target}`)

  expect(await run({ action: 'remove', id })).toBe(`Removed folder ${id}.`)
  expect(await run({ action: 'list' })).toBe('No saved folders.')
})
