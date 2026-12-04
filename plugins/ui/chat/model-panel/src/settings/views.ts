import { div, dynamicChild, show } from '@vaakx-dev/vrui'
import { favouritesPage } from './favourites'
import type { Page } from './page'
import { picksSection } from './picks'
import { sourcePage } from './source/page'
import { sourcesKey, sourcesSection } from './sources'

const withProblem = (page: Page, body: () => HTMLElement) => () =>
  div({ class: 'flex flex-col gap-6' }, show(page.problem.map(Boolean), () => div({ class: 'px-1' }, page.ctx.kit.errorText(page.problem))), body())

const topPage = (page: Page) =>
  div(
    { class: 'flex flex-col gap-6' },
    show(page.changes.read(() => page.ctx.models.list().length > 0), () => picksSection(page)),
    dynamicChild(page.changes.read(() => sourcesKey(page)), () => sourcesSection(page)),
  )

const topBody = (page: Page) => withProblem(page, () => topPage(page))

const favouritesBody = (page: Page) => withProblem(page, () => favouritesPage(page))

const sourceBody = (page: Page, id: string) => withProblem(page, () => sourcePage(page, id))

export { favouritesBody, sourceBody, topBody }
