import { hasFiles, type PickSource } from '@sand/attachments/web/contract'
import type { MenuAction } from '@sand/ui-shell/contract'
import { drawChip } from '@sand/context/contract'
import { errorMessage } from '@sand/util'
import { Watch } from '@sand/web-client/web/contract'
import { derive, listen, media, onTimeout, sig } from '@sand/reactive'
import type { ComposerContext } from '../context'
import { createCompletion } from '../complete/model'
import { createEditor } from '../editor/view'
import { createHandoff } from '../handoff'
import type { Model } from '../model'
import type { Plus } from '../plus/entries'
import { plusView } from '../plus/view'
import type { Asides } from '../send/aside'
import { sendControl } from '../send/button'
import { lastPrompt } from '../send/submit'
import type { Source } from '../complete/registry'
import { hint } from '../suggest/hint'
import type { Suggesters } from '../suggest/sources'
import type { Slots } from './slots'

export interface FieldParts {
  ctx: ComposerContext
  model: Model
  slots: Slots
  plus: Plus
  actions: () => MenuAction[]
  typed: () => void
  placeholder: () => string
  asides: Asides
  suggesters: Suggesters
}

const modified = (event: KeyboardEvent) => event.shiftKey || event.altKey || event.ctrlKey || event.metaKey

const onButton = (event: React.MouseEvent) => event.target instanceof Element && Boolean(event.target.closest('button'))

const holdMs = 450

const shortcuts = (sources: Source[]) => {
  const byChar = new Map<string, string[]>()
  for (const { char, label } of sources) byChar.set(char, [...(byChar.get(char) ?? []), label])
  return [...byChar].map(([char, labels]) => `${char} ${labels.join(', ')}`).join(' · ')
}

const saveKey = (event: KeyboardEvent) => (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 's'

export const field = ({ ctx, model, slots, plus, actions, typed, placeholder, asides, suggesters }: FieldParts) => {
  const { hasOpenLayer } = ctx.kit
  const coarse = media('(pointer: coarse)')
  const within = sig(false)
  const suggestion = derive(() => {
    const chat = model.target.chat()
    if (!chat || !model.empty.get() || model.waiting() || model.running.get()) return undefined
    return suggesters.of(chat)
  })

  const accept = () => {
    const found = suggestion.get()
    if (!found) return false
    editor.replace(found.text)
    editor.focusEnd()
    return true
  }

  const dismiss = () => {
    const found = suggestion.get()
    found?.dismiss()
    return Boolean(found)
  }

  const escape = () => {
    if (hasOpenLayer()) return false
    if (dismiss()) return true
    if (!model.stoppable.get()) return false
    void model.target.interrupt().catch(error => model.fail(errorMessage(error)))
    return true
  }

  let holding: (() => void) | undefined

  const aside = () => {
    holding = undefined
    void asides.run(model)
  }

  const recall = (event: KeyboardEvent) => {
    if (model.text.get() || modified(event)) return false
    const prompt = lastPrompt(model.target.path())
    if (!prompt?.text) return false
    model.records.add(prompt.records)
    editor.replace(prompt.text)
    return true
  }

  const sends = (event: KeyboardEvent) => event.key === 'Enter' && !event.shiftKey && !coarse.get()

  const enter = (event: KeyboardEvent) => {
    if (event.repeat) return true
    if (asides.ready()) holding ??= onTimeout(aside, holdMs)
    else void model.send()
    return true
  }

  const keydown = (event: KeyboardEvent) => {
    if (event.isComposing) return false
    if (sends(event)) return enter(event)
    if (event.repeat) return false
    if (event.key === 'Escape') return escape()
    if (event.key === 'Tab' && !modified(event)) return accept()
    if (event.key === 'ArrowUp') return recall(event)
    return false
  }

  const keyup = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || !holding) return false
    holding()
    holding = undefined
    void model.send()
    return true
  }

  const paste = (event: ClipboardEvent) => model.shelf.get()?.paste(event.clipboardData?.getData('text/plain') ?? '') ?? false

  const completion = createCompletion(ctx.kit, () => model.triggers.list.get(), model.records)
  const editor = createEditor({
    kit: ctx.kit,
    text: model.text,
    hint: hint({ kit: ctx.kit, placeholder, suggestion: () => suggestion.get(), coarse: () => coarse.get(), accept }),
    keys: { keydown, keyup, paste, drop: hasFiles },
    typed,
    completion,
    records: model.records,
    chip: drawChip(ctx),
  })

  const here = {
    conversation: model.target.conversation,
    text: () => model.text.get(),
    restore: createHandoff(model, () => editor.focusEnd()).restore,
    onSend: model.onSend,
    beforeSend: model.beforeSend,
    beginDictation: () => editor.beginDictation(model.target.conversation),
  }

  const choose = (source?: PickSource) => model.shelf.get()?.pick(source)

  const keepFocus = (event: React.MouseEvent) => {
    if (within.get() && onButton(event)) event.preventDefault()
  }

  const leave = (event: React.FocusEvent) => within.set(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))

  const focusText = (event: React.MouseEvent) => {
    if (event.target !== event.currentTarget) return
    event.preventDefault()
    editor.focusEnd()
  }

  const saveAside = (event: KeyboardEvent) => {
    if (!saveKey(event) || !asides.ready()) return
    event.preventDefault()
    void asides.run(model)
  }
  const node = (
    <Watch
      source={() =>
        ['ui-panel flex flex-col bg-neutral-950 pt-3 pr-2 pb-2 pl-4 transition-colors focus-within:border-neutral-700 touch:text-base', coarse.get() ? 'text-base' : 'text-sm']
          .filter(Boolean)
          .join(' ')
      }
    >
      {look => (
        <div
          data-part="composer"
          className={look}
          onMouseDown={keepFocus}
          onFocus={() => within.set(true)}
          onBlur={leave}
          ref={node => (node ? listen(window, 'keydown', saveAside) : undefined)}
        >
          <Watch source={model.shelf}>
            {shelf =>
              shelf ? (
                <Watch source={() => !model.attached.get().length}>
                  {hiddenNow => (
                    <div className="pr-2 pb-3" hidden={hiddenNow}>
                      {shelf.view()}
                    </div>
                  )}
                </Watch>
              ) : null
            }
          </Watch>
          <div className="min-w-0 flex-1 cursor-text pr-2" onMouseDown={focusText}>
            <Watch source={model.preparing}>{busy => <div inert={busy}>{editor.node}</div>}</Watch>
          </div>
          <div className="-ml-2 mt-4 flex min-w-0 items-center gap-1">
            {plusView(ctx.kit, plus, { choose, attachable: () => Boolean(model.shelf.get()?.attachable()), touch: () => coarse.get() })}
            {slots.host('start', 'flex min-w-0 shrink items-center gap-1', here)}
            <span className="hidden min-w-2 flex-1 truncate px-1 text-xs text-neutral-500 sm:block" aria-hidden="true">
              {<Watch source={() => (model.empty.get() ? shortcuts(model.triggers.list.get()) : '')}>{value => value}</Watch>}
            </span>
            <span className="flex-1 sm:hidden" aria-hidden="true" />
            {slots.host('end', 'flex min-w-0 shrink items-center gap-1', here)}
            {sendControl(ctx.kit, model, actions, () => (asides.ready() ? () => void asides.run(model) : undefined))}
          </div>
        </div>
      )}
    </Watch>
  )

  return { node, editor, completion, here }
}

export type Field = ReturnType<typeof field>
