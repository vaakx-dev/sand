import { derive, div, list } from '@vaakx-dev/vrui'
import { automationRow } from '../jobs/automation'
import type { JobsParts } from '../jobs/parts'
import { automationsOf } from '../parts'

const watchesView = ({ parts, bot }: Pick<JobsParts, 'parts' | 'bot'>) => {
  const { kit } = parts.ctx
  const menu = kit.contextMenu()
  const watches = derive(() => automationsOf(parts, bot))
  return kit.pageBody(
    {},
    list(watches, item => item.id, item => automationRow(kit, menu, item, 'page'), div({ class: '-mx-2 flex flex-col' })),
    menu.view(),
  )
}

export { watchesView }
