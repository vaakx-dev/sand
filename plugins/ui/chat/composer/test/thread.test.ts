import { threadChange } from '@sand/web-client/contract'
import { expect, test } from 'bun:test'
import { createApp } from 'drydock'
import type { ComposerContext } from '../src/context'
import { createTurnErrors } from '../src/errors/turn'
import { threadTarget } from '../src/thread'

test('live frames leave composer status and errors alone until turn metadata changes', async () => {
  const app = createApp()
  let reads = 0
  let running = true
  const thread = {
    id: 'chat', device: 'local', version: 1, info: { title: 'Library', head: 'one' },
    get turn() { reads++; return running },
    ended: { stopReason: 'error', error: 'Offline' },
  }
  const ctx = Object.assign(app, { threads: { current: () => thread } }) as ComposerContext
  const target = threadTarget(ctx)
  const errors = createTurnErrors(ctx)
  expect(target.stoppable()).toBe(true)
  expect(errors.current.get()).toBeUndefined()
  reads = 0
  for (let i = 0; i < 60; i++) app.emit(threadChange, thread.id)
  expect(reads).toBe(0)
  running = false
  thread.version++
  app.emit(threadChange, thread.id)
  expect(target.stoppable()).toBe(false)
  expect(errors.current.get()?.text).toBe('Offline')
  await app.dispose()
})
