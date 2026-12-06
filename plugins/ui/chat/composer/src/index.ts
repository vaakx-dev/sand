import { shelves, type Shelves } from '@sand/attachments/web/contract'
import { composer as composerService, drafts, draftStore, typing as typingService, type Composer, type DraftStore } from './contract'
import { fileIndex, skillIndex, threadSelect, threadsChange } from '@sand/web-client/contract'
import { keyval } from '@sand/keyval'
import { owned, pulse } from '@sand/reactive'
import { quotedText } from '@sand/util'
import { listen, onIdle, onMount, sig } from '@vaakx-dev/vrui'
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
import { loadEditor } from './editor/view'
import { createTurnErrors, turnErrorBanner } from './errors/turn'
import { restorer } from './handoff'
import { createModel } from './model'
import { createPlaceholders } from './placeholder'
import { createPlus } from './plus/entries'
import { createAsides } from './send/aside'
import { sendsIn, type Send } from './send/outgoing'
import { createSuggesters } from './suggest/sources'
import { chooseSettings, nextSettings, threadTarget } from './thread'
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
    const plus = createPlus()
    const typing = createTyping()
    const triggers = createTriggers()
    const shelf = sig<Shelves | undefined>(undefined)
    const files = keyval<Kept>('sand-draft-files', 'drafts')
    const sends = keyval<Send[]>('sand-sending', 'sends')
    ctx.watch(shelves, found => {
      shelf.set(found)
    })

    const mounted: Field[] = []
    const live = () => mounted.at(-1)
    const track = (built: Field) =>
      onMount(built.node, () => {
        mounted.push(built)
        if (takeReply()) built.editor.focusEnd()
        return () => {
          mounted.splice(mounted.indexOf(built), 1)
        }
      })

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
      typed: typing.typed,
      asides,
      suggesters,
      placeholder: () => placeholders.text.get(),
    }

    const composer: Composer = {
      view() {
        const built = field(parts)
        track(built)
        return dock(parts, built, turnErrorBanner(ctx, model, errors))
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
      quote(text) {
        const shown = live()
        if (shown) shown.editor.quote(text)
        else model.text.update(typed => quotedText([{ kind: 'text', text: typed }, { kind: 'quote', text }]))
      },
      slot: (where, view, order) => slots.add(where, view, order),
      shared: shared.add,
      aside: asides.add,
      placeholder: placeholders.add,
      suggest: suggesters.add,
      hold: reason => model.holds.add(reason),
      restore: restorer(model, () => live()?.editor.focusEnd()),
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
    ctx.provide(composerService, composer)
    ctx.provide(drafts, session.drafts)
    ctx.provide(typingService, typing)
    ctx.effect(() => typing.stop)
    ctx.effect(() => onIdle(() => void loadEditor()))
  },
})
