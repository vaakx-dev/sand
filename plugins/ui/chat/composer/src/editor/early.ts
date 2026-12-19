import { effect, listen, type Sig } from '@sand/reactive'
import { joinDisposers } from '@sand/util'

interface Field extends EventTarget {
  textContent: string
}

const BROWSER_END_BREAK = /\n$/

function earlyInput(text: Sig<string>, typed: () => void, load: () => void) {
  let composition: PromiseWithResolvers<void> | undefined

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

    return joinDisposers(
      listen(field, 'compositionstart', () => (composition ??= Promise.withResolvers<void>())),
      listen(field, 'compositionend', () => {
        if (!composition) return
        read()
        finish()
      }),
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
    get composing() {
      return composition?.promise
    },
  }
}

export { earlyInput }
