import { threadChange } from '@sand/web-client/contract'
import { expect, test } from 'bun:test'
import { createApp } from 'drydock'
import { modelChanges } from '../src/changes'
import type { PanelContext } from '../src/context'

test('streaming does not read model state but ending the turn refreshes the panel', async () => {
  const app = createApp()
  const thread = { id: 'chat', version: 1, running: true }
  let reads = 0
  const ctx = Object.assign(app, {
    threads: { current: () => thread },
    models: { state() { reads++; return undefined } },
  }) as PanelContext
  const changes = modelChanges(ctx)
  const version = changes.version.get()
  reads = 0
  for (let i = 0; i < 60; i++) app.emit(threadChange, thread.id)
  expect(reads).toBe(0)
  expect(changes.version.get()).toBe(version)
  thread.running = false
  thread.version++
  app.emit(threadChange, thread.id)
  expect(changes.version.get()).toBe(version + 1)
  await app.dispose()
})
