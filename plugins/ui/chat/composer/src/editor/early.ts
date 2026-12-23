import { effect, listen, type Sig } from '@sand/reactive'
import { joinDisposers } from '@sand/util'

interface Field extends EventTarget {
  textContent: string
  blur(): void
}

const BROWSER_END_BREAK = /\n$/

function earlyInput(text: Sig<string>, typed: () => void, load: () => void) {
  let composition: (PromiseWithResolvers<void> & { commit(): void }) | undefined

  function finish() {
    composition?.resolve()
    composition = undefined
  }

  function bind(field: Field | null) {
    if (!field) return
    const value = () => field.textContent.replace(BROWSER_END_BREAK, '')
    function read() {
      text.set(value())
      typed()
    }

    function commitComposition() {
      if (!composition) return
      read()
      finish()
    }

    const commit = () => {
      field.blur()
      commitComposition()
    }

    return joinDisposers(
      listen(field, 'compositionstart', () => (composition ??= { ...Promise.withResolvers<void>(), commit })),
      listen(field, 'compositionend', commitComposition),
      listen(field, 'input', read),
      effect(() => {
        const draft = text.get()
        if (draft === value()) return
        field.textContent = draft
        finish()
        if (draft) load()
      }),
      finish,
    )
  }

  return {
    bind,
    commit: () => composition?.commit(),
    get composing() {
      return composition?.promise
    },
  }
}

export { earlyInput }
