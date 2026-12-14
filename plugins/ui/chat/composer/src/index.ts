import { shelves, type Shelves } from '@sand/attachments/web/contract'
import { contextLink } from '@sand/chats/contract'
import { composer as composerService, drafts, draftStore, typing as typingService, type Composer, type DraftStore } from './contract'
import { fileIndex, skillIndex, threadSelect, threadsChange } from '@sand/web-client/contract'
import { keyval } from '@sand/keyval'
import { owned, pulse } from '@sand/reactive'
import { quotedText } from '@sand/util'
import { collectScope, disposeAll, div, list, listen, mount, onMount, scoped, sig, untrack, type Disposer } from '@vaakx-dev/vrui'
import { definePlugin } from 'drydock'
import { fileTrigger } from './complete/files'
import { createTriggers } from './complete/registry'
import { skillTrigger } from './complete/skills'
import { inject } from './context'
import { dock } from './dock/dock'
import { field, type Field } from './dock/field'
import { createSlots } from './dock/slots'
import { draftSession } from './drafts/session'
import type { Kept } from './drafts/store'
import { spacedLink } from './editor/chips/place'
import { createTurnErrors, turnErrorBanner } from './errors/turn'
import { createHandoff } from './handoff'
import { createModel } from './model'
import { createPlaceholders } from './placeholder'
import { createPlus } from './plus/entries'
import { createAsides } from './send/aside'
import { createSendMenu } from './send/menu'
import { sendsIn, type Send } from './send/outgoing'
import { createSuggesters } from './suggest/sources'
import { chooseSettings, nextSettings, threadTarget } from './thread'
import { replyBubble } from './quote/bubble'
import { takeReply } from './reply'
import { createTyping } from './typing'

export default definePlugin({
  name: 'composer',
  description: 'Prompt field: send, pending messages, completion, attachments, context, unsent drafts, slots for other controls',
  inject,
  apply(ctx) {
    const shared = createSlots()
    const slots = createSlots(shared)
    const asides = createAsides()
    const suggesters = createSuggesters()
    const store = sig<DraftStore | undefined>(undefined)
    const menu = createSendMenu()
    const plus = createPlus()
    const typing = createTyping()
    const triggers = createTriggers()
    const shelf = sig<Shelves | undefined>(undefined)
    const files = keyval<Kept>('sand-draft-files', 'drafts')
    const sends = keyval<Send[]>('sand-sending', 'sends')
    ctx.watch(shelves, found => {
      shelf.set(found)
    })

    interface KeptDock {
      id: number
      node: HTMLElement
      built: Field
      scope: Disposer[]
    }

    const mounted: Field[] = []
    const live = () => mounted.at(-1)
    const parked = sig<KeptDock[]>([])
    const unmountParked = mount(
      document.body,
      list(
        parked,
        entry => entry.id,
        entry => div({ class: 'contents' }, untrack(() => entry.get().node)),
        div({ class: 'hidden' }),
      ),
    )
    let nextDockId = 0
    const MAX_PARKED = 2

    const { model, session, errors, placeholders } = owned(ctx, () => {
      const model = createModel(threadTarget(ctx), [triggers], shelf, sendsIn(sends, 'threads'))
      const session = draftSession(ctx, model, () => store.get(), files, () => mounted.forEach(built => built.completion.close()))
      const inThread = pulse(ctx, [threadSelect, threadsChange]).read(() => Boolean(ctx.threads.current()))
      listen(window, 'pagehide', () => session.keep())
      return { model, session, errors: createTurnErrors(ctx), placeholders: createPlaceholders(() => (inThread.get() ? 'Reply' : 'Ask anything')) }
    })

    const settings = () => nextSettings(ctx, model.picked.get())
    const choose = chooseSettings(ctx, model)
    const parts = {
      ctx,
      model,
      slots,
      plus,
      actions: menu.actions,
      typed: typing.typed,
      asides,
      suggesters,
      placeholder: () => placeholders.text.get(),
    }

    const createDock = (): KeptDock => {
      const { value, scope } = collectScope(() => {
        const built = field(parts)
        return { built, node: dock(parts, built, turnErrorBanner(ctx, model, errors)) }
      })
      return { id: ++nextDockId, ...value, scope }
    }

    const takeDock = () => {
      const current = untrack(() => parked.get())
      const reused = current.at(-1)
      if (!reused) return createDock()
      parked.set(current.slice(0, -1))
      return reused
    }

    const releaseDock = (entry: KeptDock) => {
      entry.built.completion.close()
      const current = untrack(() => parked.get())
      if (current.length >= MAX_PARKED) {
        disposeAll(entry.scope)
        return
      }
      parked.set([...current, entry])
    }

    ctx.effect(() => () => {
      for (const entry of untrack(() => parked.get())) disposeAll(entry.scope)
      parked.set([])
      unmountParked()
    })

    const composer: Composer = {
      view() {
        const entry = takeDock()
        const holder = div({ class: 'contents' }, entry.node)
        onMount(holder, () => {
          mounted.push(entry.built)
          if (takeReply()) entry.built.editor.focusEnd()
          return () => {
            const at = mounted.indexOf(entry.built)
            if (at >= 0) mounted.splice(at, 1)
          }
        })
        scoped(() => releaseDock(entry))
        return holder
      },
      focus: () => live()?.editor.focus(),
      value: () => model.text.get(),
      set(value) {
        model.text.set(value)
        live()?.editor.focusEnd()
      },
      insert(value) {
        const shown = live()
        if (shown) shown.editor.insert(value)
        else model.text.update(text => text + value)
      },
      reference(record) {
        model.records.add([record])
        const link = contextLink(record)
        const shown = live()
        if (shown) shown.editor.reference(link)
        else model.text.update(text => text + spacedLink(link, text.slice(-1), ''))
      },
      quote(text) {
        const shown = live()
        if (shown) shown.editor.quote(text)
        else model.text.update(typed => quotedText([{ kind: 'text', text: typed }, { kind: 'quote', text }]))
      },
      attach: content => model.attached.update(list => [...list, ...content]),
      slot: (where, view, order) => slots.add(where, view, order),
      shared: shared.add,
      aside: asides.add,
      placeholder: placeholders.add,
      suggest: suggesters.add,
      hold: reason => model.holds.add(reason),
      ...createHandoff(model, () => live()?.editor.focusEnd()),
      sendMenu: menu.add,
      plus: plus.add,
      trigger: triggers.add,
      command: triggers.addCommand,
      settings,
      choose,
      sending: model.sending,
      send: model.sendTo,
    }

    void session.start()
    void model.resume()
    ctx.watch(draftStore, found => {
      store.set(found)
      if (found) void session.start()
    })
    ctx.on(threadSelect, session.open)
    ctx.watch(fileIndex, found => found && triggers.add(fileTrigger(found, ctx.threads)))
    ctx.watch(skillIndex, found => found && triggers.add(skillTrigger(() => found.list())))
    ctx.effect(() => () => session.keep())
    replyBubble(ctx, composer.quote)
    ctx.provide(composerService, composer)
    ctx.provide(drafts, session.drafts)
    ctx.provide(typingService, typing)
    ctx.effect(() => typing.stop)
  },
})
