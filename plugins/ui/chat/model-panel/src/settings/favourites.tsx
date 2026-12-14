import { reactView, Rows, slot, When } from '@sand/web-client/web/contract'
import type { ModelInfo } from '@sand/accounts/contract'
import { favouritesOf } from '@sand/model-picker/contract'
import { derive, sig, untrack, type Sig } from '@sand/reactive'
import { LIST, type Page } from './page'
import { logo } from './parts'
import { starButton } from './star'

const whereText = (model: ModelInfo) => (model.via ? `On ${model.via}` : '')

const menuOf = (page: Page, model: ModelInfo, unstar: (model: ModelInfo) => void) =>
  page.ctx.modelPicker.menu({
    model,
    toggleFavourite: () => unstar(model),
    toggleHidden: () => void page.run(() => page.catalog.hide(model.id, !model.hidden)),
    ...(model.added && { remove: () => page.call(() => page.catalog.remove(model.id)) }),
  })

const favouriteRow = (page: Page, row: Sig<ModelInfo>, unstar: (model: ModelInfo) => void) => {
  const { kit } = page.ctx
  const { contextMenu, settingsRow } = kit
  const menu = contextMenu()
  const spec = () => menuOf(page, row.get(), unstar)
  return settingsRow(
    {
      ...menu.target(spec),
      lead: logo(
        kit,
        untrack(() => row.get().provider),
      ),
      title: () => row.get().label,
      detail: () => whereText(row.get()),
    },
    starButton(
      kit,
      untrack(() => row.get().label),
      true,
      () => unstar(row.get()),
    ),
    menu.button(spec),
    menu.view(),
  )
}

export const favouritesPage = (page: Page) => {
  const { emptyState, settingsSection } = page.ctx.kit
  const removed = sig(new Set<string>())
  const all = page.changes.read(() => page.ctx.models.list())
  const known = page.changes.read(() => page.ctx.models.known())
  const models = derive(() => {
    const gone = removed.get()
    return favouritesOf(all.get()).filter(model => !gone.has(model.id))
  })
  const unstar = (model: ModelInfo) => {
    removed.update(set => new Set(set).add(model.id))
    page
      .call(() => page.catalog.favourite(model.id, false))
      .catch(failure => {
        page.fail(failure)
        removed.update(set => new Set([...set].filter(id => id !== model.id)))
      })
  }
  return (
    <div className="flex flex-col gap-6">
      {slot(
        settingsSection(
          {},
          reactView(
            <When source={() => known.get() && !models.get().length}>
              {() => emptyState({ text: 'No favourites yet.', action: { label: 'Choose an account', run: () => page.go(LIST) } })}
            </When>,
          ),
          reactView(
            <Rows items={models} identify={model => model.id}>
              {row => favouriteRow(page, row, unstar)}
            </Rows>,
          ),
        ),
      )}
    </div>
  )
}
