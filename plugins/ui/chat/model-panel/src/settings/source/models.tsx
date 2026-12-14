import type { SourceInfo } from '@sand/accounts/contract'
import type { Choice, Kit } from '@sand/ui-kit/contract'
import { reactView, Rows, slot, Watch, When } from '@sand/web-client/web/contract'
import { derive } from '@sand/reactive'
import { addRow } from './add'
import type { Catalog } from './catalog'
import type { Filter, Mode } from './filter'
import { modelRow } from './row'

const toolbar = (kit: Kit, catalog: Catalog, filter: Filter) => {
  const { searchField, segmented } = kit
  const total = derive(() => catalog.models.get()?.length ?? 0)
  const shown = derive(() => catalog.models.get()?.filter(model => !model.hidden).length ?? 0)
  const choices = (): Choice<Mode>[] => [
    { value: 'shown', label: `Shown ${shown.get()}` },
    { value: 'all', label: `All ${total.get()}` },
  ]
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex min-w-48 flex-1">
        {slot(
          searchField({
            placeholder: () => (total.get() ? `Search ${total.get()} models` : 'Search models'),
            'aria-label': 'Search models',
            bindValue: filter.query,
          }),
        )}
      </div>
      <Watch source={derive(() => `${shown.get()} ${total.get()}`)}>
        {() =>
          segmented(
            choices(),
            () => filter.mode.get(),
            mode => filter.mode.set(mode),
            { label: 'Which models' },
          )
        }
      </Watch>
    </div>
  )
}

const emptyText = (catalog: Catalog, filter: Filter) => {
  if (filter.query.get().trim()) return 'No matches.'
  if (filter.mode.get() === 'shown' && catalog.models.get()?.length) return 'None shown yet. Pick some under All.'
  return 'No models yet.'
}

type Status = 'error' | 'loading' | 'rows' | 'empty'

const statusOf = (catalog: Catalog, filter: Filter): Status => {
  if (!catalog.models.get()) return catalog.error.get() ? 'error' : 'loading'
  return filter.found.get().length ? 'rows' : 'empty'
}

const status = ({ emptyState, errorState, loadingState }: Kit, catalog: Catalog, filter: Filter) => (
  <Watch source={derive(() => statusOf(catalog, filter))}>
    {state => {
      if (state === 'error') return errorState({ surface: 'group', text: () => catalog.error.get(), retry: () => void catalog.reload() })
      if (state === 'rows') return null
      if (state === 'loading') return loadingState({ surface: 'group' })
      return emptyState({ text: () => emptyText(catalog, filter) })
    }}
  </Watch>
)

export const modelsSection = (kit: Kit, source: SourceInfo, catalog: Catalog, filter: Filter) => {
  const { listRow, settingsSection } = kit
  return (
    <div className="flex flex-col gap-2">
      {slot(source.search ? toolbar(kit, catalog, filter) : null)}
      {slot(
        settingsSection(
          {},
          reactView(
            <>
              {status(kit, catalog, filter)}
              <Rows items={filter.rows} identify={model => model.id}>
                {row => modelRow(kit, row, catalog, filter.keep)}
              </Rows>
              <When source={filter.more.map(more => more > 0)}>
                {() => listRow({ surface: 'group', title: () => `Show ${filter.more.get()} more`, onClick: filter.showMore })}
              </When>
            </>,
          ),
          source.slugs ? addRow(kit, catalog, model => filter.keep(model.id)) : null,
        ),
      )}
    </div>
  )
}
