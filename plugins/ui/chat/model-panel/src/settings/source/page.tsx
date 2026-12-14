import type { SourceInfo } from '@sand/accounts/contract'
import { slot, Watch } from '@sand/web-client/web/contract'
import { accountsAction } from '../accounts'
import type { Page } from '../page'
import { createCatalog } from './catalog'
import { createFilter } from './filter'
import { modelsSection } from './models'
import { optionsSection } from './options'

const body = (page: Page, first: SourceInfo, latest: () => SourceInfo) => {
  const catalog = createCatalog(page, first.id)
  const filter = createFilter(first, catalog)
  return (
    <div className="flex flex-col gap-6">
      {slot(modelsSection(page.ctx.kit, first, catalog, filter))}
      {slot(optionsSection(page, latest))}
    </div>
  )
}

const gone = (page: Page) => page.ctx.kit.emptyState({ text: 'This account is signed out.', action: accountsAction(page, 'Sign in again') })

export const sourcePage = (page: Page, id: string) => {
  const info = page.changes.read(() => page.source(id))
  return (
    <Watch source={info.map(found => !!found)}>
      {() => {
        const first = info.get()
        return first ? body(page, first, () => info.get() ?? first) : gone(page)
      }}
    </Watch>
  )
}
