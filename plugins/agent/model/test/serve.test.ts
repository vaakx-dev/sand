import { llmLimits, llmModels } from '@sand/accounts/contract'
import { startSand, type Sand } from '@sand/harness'
import { afterEach, expect, test } from 'bun:test'
import { modelsChange, pickSet, type ModelsUpdate } from '../src/contract'

let sand: Sand | undefined

afterEach(async () => {
  await sand?.stop()
  sand = undefined
})

test('modelsChange broadcasts only when catalog or picks change and ignores llmLimits', async () => {
  sand = await startSand([{ id: 'fake', models: ['alpha', 'beta'], replies: [] }])

  const broadcasts: ModelsUpdate[] = []
  sand.hear(modelsChange, payload => broadcasts.push(payload))

  sand.app.emit(llmLimits, { source: 'fake', windows: [], updated: Date.now() })
  expect(broadcasts).toHaveLength(0)

  sand.app.emit(llmModels)
  expect(broadcasts).toHaveLength(0)

  await sand.ask(pickSet, { use: 'default', model: 'fake/beta' })
  expect(broadcasts).toHaveLength(1)
  expect(broadcasts[0]?.picks.chosen.default?.model).toBe('fake/beta')

  sand.app.emit(llmModels)
  expect(broadcasts).toHaveLength(1)

  sand.app.emit(llmLimits, { source: 'fake', windows: [], updated: Date.now() })
  expect(broadcasts).toHaveLength(1)
})
