import { expect, test } from 'bun:test'
import { Keeper } from '../src/keeper'
import { defaultSlots, heavyCommand, Slots } from '../src/slots'

test('default slots scale with available CPUs and leave room for light commands', async () => {
  expect(defaultSlots(1)).toEqual({ concurrent: 3, heavy: 1 })
  const slots = new Slots()
  const signal = new AbortController().signal
  const notices: string[] = []
  const acquire = (command: string) => slots.acquire({ capacity: defaultSlots(16), foreground: true, heavy: heavyCommand(command) }, signal, message => notices.push(message))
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
  const slots = new Slots()
  const claim = { capacity: { concurrent: 2, heavy: 1 }, foreground: true, heavy: false }
  const signal = new AbortController().signal
  const order: string[] = []
  const waited: string[] = []

  const r1 = await slots.acquire(claim, signal)
  const r2 = await slots.acquire(claim, signal)

  const p3 = slots.acquire(claim, signal, running => waited.push(running)).then(release => {
    order.push('third')
    return release
  })
  const p4 = slots.acquire(claim, signal, running => waited.push(running)).then(release => {
    order.push('fourth')
    return release
  })

  expect(waited).toEqual(['Waiting for a shell slot (2 running)…', 'Waiting for a shell slot (2 running)…'])
  r1()
  r1()
  const r3 = await p3
  expect(order).toEqual(['third'])

  r2()
  const r4 = await p4
  expect(order).toEqual(['third', 'fourth'])

  r3()
  r4()

  const r5 = await slots.acquire(claim, signal)
  const r6 = await slots.acquire(claim, signal)
  r5()
  r6()
})

test('aborted waiter rejects and does not leak a slot', async () => {
  const slots = new Slots()
  const claim = { capacity: { concurrent: 1, heavy: 1 }, foreground: true, heavy: false }
  const held = await slots.acquire(claim, new AbortController().signal)

  const cancelled = new AbortController()
  const waiting = slots.acquire(claim, cancelled.signal)
  cancelled.abort(new Error('cancelled'))
  await expect(waiting).rejects.toThrow('cancelled')

  const next = slots.acquire(claim, new AbortController().signal)
  held()
  const releaseNext = await next
  releaseNext()
})

test('classifies heavy build/test/typecheck commands without catching light commands', () => {
  expect(heavyCommand('bun test plugins/agent/shell')).toBe(true)
  expect(heavyCommand('bunx tsc --noEmit')).toBe(true)
  expect(heavyCommand('bunx tsrs --noEmit --singleThreaded')).toBe(true)
  expect(heavyCommand('cargo build --release')).toBe(true)
  expect(heavyCommand('bun run check')).toBe(true)
  expect(heavyCommand('git status -sb')).toBe(false)
  expect(heavyCommand('bun -e "console.log(1)"')).toBe(false)
})

test('queues heavy commands at the heavy limit without blocking light commands', async () => {
  const slots = new Slots()
  const heavy = { capacity: { concurrent: 4, heavy: 2 }, foreground: true, heavy: true }
  const signal = new AbortController().signal
  const notices: string[] = []

  const h1 = await slots.acquire(heavy, signal)
  const h2 = await slots.acquire(heavy, signal)

  let thirdStarted = false
  const h3Promise = slots.acquire(heavy, signal, msg => notices.push(msg)).then(release => {
    thirdStarted = true
    return release
  })

  const light = await slots.acquire({ ...heavy, heavy: false }, signal)
  expect(thirdStarted).toBe(false)
  expect(notices).toEqual(['Waiting for a heavy command slot (2 running)…'])
  light()

  h1()
  const h3 = await h3Promise
  expect(thirdStarted).toBe(true)

  h2()
  h3()
})

test('background work shares the heavy limit with foreground commands and skips light commands', async () => {
  const slots = new Slots()
  const heavy = { capacity: { concurrent: 4, heavy: 2 }, foreground: true, heavy: true }
  const signal = new AbortController().signal
  const notices: string[] = []

  const light = await slots.acquire({ ...heavy, foreground: false, heavy: false }, signal, msg => notices.push(msg))
  expect(notices).toEqual([])
  light()

  const fg = await slots.acquire(heavy, signal)
  const bg = await slots.acquire({ ...heavy, foreground: false }, signal)

  let queuedStarted = false
  const queued = slots.acquire({ ...heavy, foreground: false }, signal, msg => notices.push(msg)).then(release => {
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

test('a blocked request holds no partial capacity and other resources can proceed', async () => {
  const slots = new Slots()
  const claim = { capacity: { concurrent: 1, heavy: 1 }, foreground: true, heavy: true, resource: 'board' }
  const signal = new AbortController().signal
  const release = await slots.acquire({ ...claim, foreground: false, heavy: false }, signal)
  const queued = slots.acquire(claim, signal)
  const other = await slots.acquire({ ...claim, resource: 'simulator' }, signal)
  other()
  release()
  const next = await queued
  next()
})

test('a failed spawn frees the heavy and named leases for the next command', async () => {
  const finished = Promise.withResolvers<number>()
  const keeper = new Keeper({ started() {}, output() {}, exit: (_, code) => finished.resolve(code) })
  const capacity = { concurrent: 1, heavy: 1 }
  const resource = 'compiler'
  const command = 'cargo test'
  keeper.start({
    id: 'build', conversation: 'project', label: command, command, capacity, resource,
    argv: ['sand-does-not-exist-executable'], verbatim: false, cwd: process.cwd(),
  })
  expect(await finished.promise).not.toBe(0)
  const signal = new AbortController().signal
  expect(await keeper.foreground({ heavy: true, capacity, resource, signal }, async () => 'resumed')).toBe('resumed')
})
