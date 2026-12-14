import { reactView, slot, When } from '@sand/web-client/web/contract'
import type { ModelInfo } from '@sand/accounts/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { errorMessage } from '@sand/util'
import { keys, sig } from '@sand/reactive'
import type { Catalog } from './catalog'

export const addRow = (kit: Kit, catalog: Catalog, added: (model: ModelInfo) => void) => {
  const { errorText, secondaryAction, sectionRow, textInput } = kit
  const name = sig('')
  const busy = sig(false)
  const error = sig('')
  const ready = () => !busy.get() && !!name.get().trim()

  const add = async () => {
    if (!ready()) return
    busy.set(true)
    error.set('')
    try {
      added(await catalog.add(name.get().trim()))
      name.set('')
    } catch (failure) {
      error.set(errorMessage(failure))
    } finally {
      busy.set(false)
    }
  }

  return sectionRow(
    { class: 'flex-col items-stretch py-3' },
    reactView(
      <div className="flex items-center gap-2">
        {slot(
          textInput({
            placeholder: 'Add by model id',
            'aria-label': 'Model id',
            bindValue: name,
            onInput: () => error.set(''),
            onKeyDown: keys({ Enter: () => void add() }),
          }),
        )}
        {slot(secondaryAction({ disabled: () => !ready(), onClick: () => void add() }, 'Add'))}
      </div>,
    ),
    reactView(<When source={() => !!error.get()}>{() => errorText(() => error.get())}</When>),
  )
}
