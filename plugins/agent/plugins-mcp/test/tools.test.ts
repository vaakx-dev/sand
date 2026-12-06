import { startSand, type Sand } from '@sand/harness'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { definePlugin, inspectorPlugin, service } from 'drydock'
import { pluginTool } from '../src/tools'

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

test('plugin list puts each plugin on one line, problems first', async () => {
  const lines = String(await pluginTool.run({ action: 'list' }, { call: sand.ask })).split('\n')

  expect(lines[0]).toMatch(/^\d+ plugins: 1 failed, 1 pending, \d+ active/)
  expect(lines.slice(1, 3)).toEqual(['- broken: failed, bad config', '- waiter: pending, waiting for: absent'])
  expect(lines).toContain('- model: active')
})

test('plugin show gives a failed plugin its stack and a running one the services it provides', async () => {
  const broken = String(await pluginTool.run({ action: 'show', name: 'broken' }, { call: sand.ask }))
  const model = String(await pluginTool.run({ action: 'show', name: 'model' }, { call: sand.ask }))

  expect(broken).toStartWith('broken: failed\n')
  expect(broken).toContain('stack:\nError: bad config')
  expect(model).toStartWith('model: active\n')
  expect(model).toMatch(/^provides: .*\bmodelSettings\b/m)
})
