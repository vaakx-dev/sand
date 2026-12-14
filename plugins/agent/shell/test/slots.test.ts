import { expect, test } from 'bun:test'
import { createShellSlots, createSlots, defaultSlots, heavyCommand } from '../src/slots'

test('default slots scale with available CPUs and leave room for light commands', async () => {
  expect(defaultSlots(1)).toEqual({ concurrent: 3, heavy: 1 })
  const slots = createShellSlots(defaultSlots(16))
  const signal = new AbortController().signal
  const notices: string[] = []
  const acquire = (command: string) => slots.acquire(command, signal, message => notices.push(message))
  const heavy = await Promise.all(Array.from({ length: 8 }, () => acquire('bun test')))
  const waiting = acquire('cargo test')
  const light = await acquire('git status')
  expect(notices).toEqual(['Waiting for a heavy command slot (8 running)…'])
  light()
  for (const release of heavy) release()
  const release = await waiting
  release()
})

test('caps concurrent holders, hands off in FIFO order, and ignores duplicate release', async () => {
  const slots = createSlots(2)
  const signal = new AbortController().signal
  const order: string[] = []
  const waited: number[] = []

  const r1 = await slots.acquire(signal)
  const r2 = await slots.acquire(signal)

  const p3 = slots.acquire(signal, running => waited.push(running)).then(release => {
    order.push('third')
    return release
  })
  const p4 = slots.acquire(signal, running => waited.push(running)).then(release => {
    order.push('fourth')
    return release
  })

  expect(waited).toEqual([2, 2])
  r1()
  r1()
  const r3 = await p3
  expect(order).toEqual(['third'])

  r2()
  const r4 = await p4
  expect(order).toEqual(['third', 'fourth'])

  r3()
  r4()

  const r5 = await slots.acquire(signal)
  const r6 = await slots.acquire(signal)
  r5()
  r6()
})

test('aborted waiter rejects and does not leak a slot', async () => {
  const slots = createSlots(1)
  const held = await slots.acquire(new AbortController().signal)

  const cancelled = new AbortController()
  const waiting = slots.acquire(cancelled.signal)
  cancelled.abort(new Error('cancelled'))
  await expect(waiting).rejects.toThrow('cancelled')

  const next = slots.acquire(new AbortController().signal)
  held()
  const releaseNext = await next
  releaseNext()
})

test('classifies heavy build/test/typecheck commands without catching light commands', () => {
  expect(heavyCommand('bun test plugins/agent/shell')).toBe(true)
  expect(heavyCommand('bunx tsc --noEmit')).toBe(true)
  expect(heavyCommand('bunx tsrs --noEmit --singleThreaded')).toBe(true)
  expect(heavyCommand('bun --bun vrui-check')).toBe(true)
  expect(heavyCommand('cargo build --release')).toBe(true)
  expect(heavyCommand('bun run check')).toBe(true)
  expect(heavyCommand('git status -sb')).toBe(false)
  expect(heavyCommand('bun -e "console.log(1)"')).toBe(false)
})

test('queues heavy commands at the heavy limit without blocking light commands', async () => {
  const slots = createShellSlots({ concurrent: 4, heavy: 2 })
  const signal = new AbortController().signal
  const notices: string[] = []

  const h1 = await slots.acquire('bunx tsc --noEmit', signal)
  const h2 = await slots.acquire('bun test plugins/agent/shell', signal)

  let thirdStarted = false
  const h3Promise = slots.acquire('cargo test', signal, msg => notices.push(msg)).then(release => {
    thirdStarted = true
    return release
  })

  const light = await slots.acquire('git status', signal)
  expect(thirdStarted).toBe(false)
  expect(notices).toEqual(['Waiting for a heavy command slot (2 running)…'])
  light()

  h1()
  const h3 = await h3Promise
  expect(thirdStarted).toBe(true)

  h2()
  h3()
})

test('acquireHeavy shares the heavy limit with foreground commands and skips light commands', async () => {
  const slots = createShellSlots({ concurrent: 4, heavy: 2 })
  const signal = new AbortController().signal
  const notices: string[] = []

  const light = await slots.acquireHeavy('bun run dev', signal, msg => notices.push(msg))
  expect(notices).toEqual([])
  light()

  const fg = await slots.acquire('bunx tsrs --noEmit', signal)
  const bg = await slots.acquireHeavy('bun --bun vrui-check', signal)

  let queuedStarted = false
  const queued = slots.acquireHeavy('bun test plugins/agent/shell', signal, msg => notices.push(msg)).then(release => {
    queuedStarted = true
    return release
  })

  expect(queuedStarted).toBe(false)
  expect(notices).toEqual(['Waiting for a heavy command slot (2 running)…'])

  fg()
  const releaseQueued = await queued
  expect(queuedStarted).toBe(true)

  bg()
  releaseQueued()
})

