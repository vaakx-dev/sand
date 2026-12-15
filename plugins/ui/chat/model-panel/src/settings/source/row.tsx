import { When, Watch } from '@sand/web-client/web/contract'
import type { ModelInfo } from '@sand/accounts/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { tokens } from '@sand/util'
import { untrack, type Sig } from '@sand/reactive'
import { starButton } from '../star'
import type { Catalog } from './catalog'

export const modelRow = (kit: Kit, row: Sig<ModelInfo>, catalog: Catalog, keep: (id: string) => void) => {
  const { badge, checkMark, confirmButton, contextMenu, listRow } = kit
  const label = untrack(() => row.get().label)
  const shown = () => !row.get().hidden
  const added = row.map(model => !!model.added)
  const toggle = () => {
    const model = row.get()
    keep(model.id)
    void catalog.setHidden(model, !model.hidden)
  }
  const menu = contextMenu()
  const spec = () => catalog.menu(row.get(), keep)
  return (
    <div className="contents">
      {listRow({
        surface: 'group',
        role: 'checkbox',
        'aria-checked': () => String(shown()),
        'aria-label': `Show ${label} in the picker`,
        lead: checkMark(shown),
        title: () => row.get().label,
        meta: <span className="font-mono">{<Watch source={() => row.get().name ?? row.get().id}>{value => value}</Watch>}</span>,
        trail: [
          <When source={row.map(catalog.isNew)}>{() => badge('accent', 'New')}</When>,
          <When source={added}>{() => badge('neutral', 'Added')}</When>,
          <span className="tabular-nums">
            {
              <Watch
                source={() => {
                  const context = row.get().context
                  return context ? tokens(context) : ''
                }}
              >
                {value => value}
              </Watch>
            }
          </span>,
        ],
        ...menu.target(spec, toggle),
        actions: [
          <When source={added}>
            {() => {
              const remove = catalog.menu(row.get(), keep).actions.find(action => action.id === 'remove')
              return remove ? confirmButton({ action: remove }) : null
            }}
          </When>,
          starButton(
            kit,
            label,
            () => row.get().favourite !== undefined,
            () => void catalog.setFavourite(row.get(), row.get().favourite === undefined),
          ),
          menu.button(spec, { size: 'sm' }),
        ],
      })}
      {menu.view()}
    </div>
  )
}
