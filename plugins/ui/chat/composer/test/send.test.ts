import { createElement } from 'react'
import type { Shelves } from '@sand/attachments/web/contract'
import type { Prompt, UserContent } from '@sand/chats/contract'
import { createApp } from 'drydock'
import { collectScope, disposeAll, sig } from '@sand/reactive'
import { expect, test } from 'bun:test'
import type { ComposerContext } from '../src/context'
import { draftSession } from '../src/drafts/session'
import { earlyInput } from '../src/editor/early'
import { createModel, type Model } from '../src/model'
import type { SendsSaved } from '../src/send/outgoing'
import type { Outbound, Target } from '../src/target'

const unsaved: SendsSaved = { load: async () => [], save: async () => {} }

const delivered = (model: Model) =>
  new Promise<void>(resolve => {
    const check = () => (model.sending().some(send => !send.failed) ? setTimeout(check, 1) : resolve())
    check()
  })

const targetIn = (conversation: () => string, deliver: (to: { conversation: string }, message: Outbound) => Promise<void>): Target => ({
  place: { device: () => undefined, thread: () => undefined },
  running: () => false,
  stoppable: () => false,
  delivery: () => 'now',
  pcName: () => 'sand',
  name: () => 'helper',
  conversation,
  chat: () => ({ id: conversation() }),
  path: () => [],
  ready: () => true,
  destination: () => ({ conversation: conversation() }),
  shownIn: to => to.conversation,
  deliver,
  interrupt: async () => {},
})

const tick = () => new Promise(resolve => setTimeout(resolve))

const act = (model: Model, prompt: string, action: string) =>
  model
    .sending()
    .find(send => send.prompt === prompt)
    ?.actions.find(found => found.id === action)
    ?.run()

const actionsOn = (model: Model, prompt: string) =>
  model
    .sending()
    .find(send => send.prompt === prompt)
    ?.actions.map(action => action.id)

const slowUploads = () => {
  const uploads: PromiseWithResolvers<UserContent[]>[] = []
  const shelves: Shelves = {
    create: () => ({
      attachable: () => true,
      rejected: () => false,
      pick: () => {},
      paste: () => false,
      view: () => createElement('div'),
      drops: () => createElement('div'),
    }),
    content: () => {
      const upload = Promise.withResolvers<UserContent[]>()
      uploads.push(upload)
      return upload.promise
    },
    uploaded: () => [],
    progress: () => undefined,
    shown: () => [],
  }
  return { shelves, uploads }
}

const sendWithPhoto = (model: Model, text: string) => {
  model.text.set(text)
  model.attached.set([new File(['pixels'], `${text}.png`)])
  return model.send()
}

const sandLosingFirstAnswer = () => {
  const delivered = new Map<string, Prompt>()
  let answers = 0
  const target = targetIn(
    () => 'helper',
    async (_to, { id, text }) => {
      if (!delivered.has(id)) delivered.set(id, text)
      if (answers++ === 0) throw new Error('thread.send got no answer within 30s')
    },
  )
  return { target, delivered }
}

const twoThreads = () => {
  const open = sig('first')
  const arrived: { thread: string; text: string }[] = []
  let failures = 1
  const target = targetIn(
    () => open.get(),
    async (to, { text }) => {
      if (failures-- > 0) throw new Error('the PC went away')
      arrived.push({ thread: to.conversation, text })
    },
  )
  return { open, arrived, target }
}

test('an accepted send clears the loading field before delivery and preserves the next edit', async () => {
  const delivery = Promise.withResolvers<void>()
  const target = targetIn(() => 'thread', () => delivery.promise)
  const model = createModel(target, [], sig(undefined), unsaved)
  const early = earlyInput(model.text, () => {}, () => {})
  const field = Object.assign(new EventTarget(), { textContent: '', blur() {} })
  const detach = early.bind(field)
  field.dispatchEvent(new Event('compositionstart'))
  field.textContent = 'Review the release'
  field.dispatchEvent(new Event('input'))
  const release = model.holds.add(() => 'Not ready')
  await model.send()
  expect(field.textContent).toBe('Review the release')
  release()
  void model.send()
  expect(field.textContent).toBe('')
  expect(model.draft().text).toBe('')
  expect(model.sending()).toMatchObject([{ prompt: 'Review the release' }])
  field.textContent += 'Next edit'
  field.dispatchEvent(new Event('input'))
  delivery.resolve()
  await delivered(model)
  expect(model.draft().text).toBe('Next edit')
  detach?.()
})

test('only an accepted Send ends draft input, before the composer clears', async () => {
  const { target } = twoThreads()
  const model = createModel(target, [], sig(undefined), unsaved)
  const submitted: string[] = []
  const input = new AbortController()
  model.onSend(() => submitted.push(model.text.get()), input.signal)
  model.text.set('First words')
  const release = model.holds.add(() => 'Not ready')
  await model.send()
  expect(submitted).toEqual([])
  release()
  void model.send()
  expect(submitted).toEqual(['First words'])
  expect(model.text.get()).toBe('')
  input.abort()
  model.text.set('Next message')
  await model.send()
  await delivered(model)
  expect(submitted).toEqual(['First words'])
})

test('only the first message uses the draft ID when two sends precede thread creation', async () => {
  const draft = { id: 'draft', device: 'office', cwd: '' }
  const opened = Promise.withResolvers<void>()
  const ids: string[] = []
  const target = targetIn(() => draft.id, async (_, message) => {
    ids.push(message.id)
    await opened.promise
  })
  target.destination = () => ({ conversation: draft.id, draft })
  const model = createModel(target, [], sig(undefined), unsaved)
  model.text.set('Check again')
  await model.send()
  model.text.set('Check again')
  await model.send()
  const shown = model.sending().map(send => send.id)
  expect(shown[0]).toBe(draft.id)
  expect(new Set(shown).size).toBe(2)
  opened.resolve()
  await delivered(model)
  expect(ids).toEqual(shown)
})

test('a message sent again after its answer was lost reaches sand once', async () => {
  const { target, delivered: sent } = sandLosingFirstAnswer()
  const model = createModel(target, [], sig(undefined), unsaved)
  model.text.set('ship it')

  model.send()
  expect(model.text.get()).toBe('')
  expect(model.sending()).toMatchObject([{ conversation: 'helper', prompt: 'ship it' }])
  await delivered(model)
  expect(model.sending()).toEqual([])
  expect(model.failure.get()?.text).toContain('Your message is still here')
  expect(model.text.get()).toBe('ship it')

  model.send()
  await delivered(model)
  expect(model.failure.get()).toBeUndefined()
  expect(model.text.get()).toBe('')
  expect([...sent.values()]).toHaveLength(1)
})

test('a message keeps going to the thread it was sent in after you open another, and waits there to retry when it fails', async () => {
  const { open, arrived, target } = twoThreads()
  const model = createModel(target, [], sig(undefined), unsaved)
  model.text.set('look at this')
  model.send()
  open.set('second')
  await delivered(model)

  expect(model.text.get()).toBe('')
  const [failed] = model.sending()
  expect(failed).toMatchObject({ conversation: 'first', failed: true })

  await failed?.actions.find(action => action.id === 'retry')?.run()
  await delivered(model)
  expect(arrived).toEqual([{ thread: 'first', text: 'look at this' }])
  expect(model.sending()).toEqual([])
})

test('a message removed or edited while it waits behind another never reaches sand, and the one already on its way can no longer be taken back', async () => {
  const answered = Promise.withResolvers<void>()
  const arrived: string[] = []
  const target = targetIn(
    () => 'helper',
    async (_to, { text }) => {
      arrived.push(text)
      await answered.promise
    },
  )
  const model = createModel(target, [], sig(undefined), unsaved)
  for (const text of ['first', 'second', 'third']) {
    model.text.set(text)
    await model.send()
  }
  await tick()

  expect(actionsOn(model, 'first')).toEqual([])
  await act(model, 'second', 'remove')
  await act(model, 'third', 'edit')
  expect(model.text.get()).toBe('third')
  model.text.set('third, reworded')
  await model.send()
  answered.resolve()
  await delivered(model)

  expect(arrived).toEqual(['first', 'third, reworded'])
})

test('a message removed while its files upload is never sent, and its failed upload stays out of the composer', async () => {
  const { shelves, uploads } = slowUploads()
  const open = sig('photos')
  const arrived: string[] = []
  const target = targetIn(
    () => open.get(),
    async (_to, { text }) => void arrived.push(text),
  )
  const model = createModel(target, [], sig(shelves), unsaved)
  await sendWithPhoto(model, 'scan')
  open.set('notes')
  await sendWithPhoto(model, 'photo')
  await tick()

  await act(model, 'scan', 'remove')
  await act(model, 'photo', 'remove')
  const [scan, photo] = uploads
  photo?.reject(new Error('the upload was cut off'))
  scan?.resolve([])
  await tick()

  expect(arrived).toEqual([])
  expect(model.text.get()).toBe('')
  expect(model.failure.get()).toBeUndefined()
})

test('an empty draft keeps Stop available while the mic is active and another chat cannot discard it', async () => {
  const { target, open } = twoThreads()
  let stops = 0
  const model = createModel({ ...target, running: () => true, stoppable: () => true, interrupt: async () => { stops++ } }, [], sig(undefined), unsaved)
  const input = new AbortController()
  model.beforeSend(async () => { throw new Error('Unexpected submission') }, input.signal)
  model.onSend(() => input.abort(), input.signal)
  expect(model.stopTurn.get()).toBe(true)
  await model.send()
  expect(stops).toBe(1)
  open.set('second')
  model.text.set('Different chat')
  await model.send()
  expect(input.signal.aborted).toBe(false)
  input.abort()
})

test('Send waits for draft input once, even before the first words, and never sends into another chat', async () => {
  const { target, open } = twoThreads()
  const model = createModel(target, [], sig(undefined), unsaved)
  const input = new AbortController()
  const ready = Promise.withResolvers<boolean>()
  model.beforeSend(() => ready.promise, input.signal)
  const sending = model.send()
  expect(model.preparing.get()).toBe(true)
  await model.send()
  expect(model.sending()).toEqual([])
  model.text.set('Complete message')
  input.abort()
  ready.resolve(true)
  await sending
  expect(model.preparing.get()).toBe(false)
  expect(model.sending()).toMatchObject([{ conversation: 'first', prompt: 'Complete message' }])
  const next = new AbortController()
  model.beforeSend(async () => true, next.signal)
  const switched = model.send()
  open.set('second')
  model.text.set('Another draft')
  await switched
  expect(model.text.get()).toBe('Another draft')
  next.abort()
})


test('switching threads preserves untouched drafts without saving or deleting them', async () => {
  const app = createApp()
  const ctx = Object.assign(app, { threads: { current: () => ({ id: 'first' }) } }) as ComposerContext
  const writes: [string, string | undefined][] = []
  const target = targetIn(() => 'first', async () => {})
  const model = createModel(target, [], sig(undefined), unsaved)
  const { value: session, scope } = collectScope(() => draftSession(ctx, model, () => ({
    read: async id => id === 'first' ? { text: 'keep this', items: [], updated: 1 } : undefined,
    all: async () => [],
    async write(id, draft) { writes.push([id, draft?.text]) },
  }), { get: async () => undefined, all: async () => [], async put() {}, async remove() {} }, () => {}))
  try {
    await session.start()
    expect(model.text.get()).toBe('keep this')
    session.open('second')
    await tick()
    session.keep()
    session.open('third')
    await tick()
    model.text.set('transient')
    model.text.set('')
    session.keep()
    expect(writes).toEqual([])
    model.text.set('save this')
    session.keep()
    session.open('first')
    await tick()
    model.text.set('')
    session.keep()
    expect(writes).toEqual([['third', 'save this'], ['first', undefined]])
  } finally {
    disposeAll(scope)
    await app.dispose()
  }
})
