import { startSand, type Sand } from '@sand/harness'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { definePlugin, inspectorPlugin, service } from 'drydock'
import { pluginTool } from '../src/plugins/tools'

let sand: Sand

const absent = service<object>('absent')

beforeAll(async () => {
  sand = await startSand([{ id: 'fake', models: ['a'], replies: [] }], { plugins: ['extend/plugins'] })
  sand.app.plugin(inspectorPlugin)
  sand.app.plugin(definePlugin({ name: 'waiter', inject: { absent }, apply() {} }))
  sand.app.plugin(
    definePlugin({
      name: 'broken',
      apply() {
        throw new Error('bad config')
      },
    }),
  )
  await sand.app.settled()
})

afterAll(() => sand.stop())

test('plugin list defaults to summary counts and non-active problems, and filters by status or query', async () => {
  const summaryLines = String(await pluginTool.run({ action: 'list' }, { call: sand.ask })).split('\n')

  expect(summaryLines[0]).toMatch(/^\d+ plugins: 1 failed, 1 pending, \d+ active/)
  expect(summaryLines.slice(1, 3)).toEqual(['- broken: failed, bad config', '- waiter: pending, waiting for: absent'])
  expect(summaryLines).not.toContain('- model: active')
  expect(summaryLines.at(-1)).toMatch(/^\(\d+ active plugins omitted; pass status: "all" or query to list them\)$/)

  const allLines = String(await pluginTool.run({ action: 'list', status: 'all' }, { call: sand.ask })).split('\n')
  expect(allLines).toContain('- model: active')

  const failedLines = String(await pluginTool.run({ action: 'list', status: 'failed' }, { call: sand.ask })).split('\n')
  expect(failedLines.slice(1)).toEqual(['- broken: failed, bad config'])

  const queriedLines = String(await pluginTool.run({ action: 'list', query: 'model' }, { call: sand.ask })).split('\n')
  expect(queriedLines).toContain('- model: active')
  expect(queriedLines).not.toContain('- broken: failed, bad config')
})

test('plugin show gives a failed plugin its stack and a running one the services it provides', async () => {
  const broken = String(await pluginTool.run({ action: 'show', name: 'broken' }, { call: sand.ask }))
  const model = String(await pluginTool.run({ action: 'show', name: 'model' }, { call: sand.ask }))

  expect(broken).toStartWith('broken: failed\n')
  expect(broken).toContain('problem: bad config\n')
  expect(broken).toMatch(/\nstack:\nError(?:: bad config)?\n\s+at apply\b/)
  expect(model).toStartWith('model: active\n')
  expect(model).toMatch(/^provides: .*\bmodelSettings\b/m)
})
