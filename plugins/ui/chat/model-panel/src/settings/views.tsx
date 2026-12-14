import { When, slot, Watch } from '@sand/web-client/web/contract'
import { favouritesPage } from './favourites'
import type { Page } from './page'
import { picksSection } from './picks'
import { sourcePage } from './source/page'
import { sourcesKey, sourcesSection } from './sources'

const withProblem = (page: Page, body: () => React.ReactElement) => () => (
  <div className="flex flex-col gap-6">
    <When source={page.problem.map(Boolean)}>{() => <div className="px-1">{slot(page.ctx.kit.errorText(() => page.problem.get()))}</div>}</When>
    {slot(body())}
  </div>
)

const topPage = (page: Page) => (
  <div className="flex flex-col gap-6">
    <When source={page.changes.read(() => page.ctx.models.list().length > 0)}>{() => picksSection(page)}</When>
    <Watch source={page.changes.read(() => sourcesKey(page))}>{() => sourcesSection(page)}</Watch>
  </div>
)

const topBody = (page: Page) => withProblem(page, () => topPage(page))

const favouritesBody = (page: Page) => withProblem(page, () => favouritesPage(page))

const sourceBody = (page: Page, id: string) => withProblem(page, () => sourcePage(page, id))

export { favouritesBody, sourceBody, topBody }
