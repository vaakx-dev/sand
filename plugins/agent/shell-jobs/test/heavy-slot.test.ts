import { type Job, jobNote } from '@sand/jobs/contract'
import type { ShellRunner } from '@sand/shell/contract'
import { expect, test } from 'bun:test'
import { createApp } from 'drydock'
import { withinHeavySlot } from '../src/work'

const fakeJob = (command: string): Job => ({
  id: 'job-1',
  parent: 'session-1',
  label: command,
  command,
  cwd: process.cwd(),
  status: 'running',
  started: Date.now(),
  cancel: () => {},
})

const runnerWith = (acquireHeavy: ShellRunner['acquireHeavy']): ShellRunner => ({
  name: 'test',
  run: async () => ({ code: 0, timedOut: false, stdout: '', stderr: '' }),
  start: () => ({ exited: Promise.resolve(0), kill: async () => {} }),
  attach: () => ({ exited: Promise.resolve(0), kill: async () => {} }),
  follow: () => () => {},
  outlives: () => false,
  acquireHeavy,
})

test('withinHeavySlot waits on the heavy slot, emits a note, and releases when work ends', async () => {
  const app = createApp()
  const notes: string[] = []
  app.on(jobNote, note => {
    notes.push(note.text)
  })

  const gate = Promise.withResolvers<void>()
  let released = 0
  const runner = runnerWith(async (_command, _signal, onWait) => {
    onWait?.('Waiting for a heavy command slot (2 running)…')
    await gate.promise
    return () => {
      released++
    }
  })

  let ran = false
  const work = withinHeavySlot(app, runner, async () => {
    ran = true
    return 'done'
  })

  const pending = work(new AbortController().signal, fakeJob('bun test plugins/agent/shell-jobs'))
  await Bun.sleep(10)
  expect(ran).toBe(false)
  expect(notes).toEqual(['Waiting for a heavy command slot (2 running)…'])
  expect(released).toBe(0)

  gate.resolve()
  expect(await pending).toBe('done')
  expect(ran).toBe(true)
  expect(released).toBe(1)
  await app.dispose()
})
