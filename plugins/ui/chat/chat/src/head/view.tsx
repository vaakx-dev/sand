import { useSignal, type Pulse } from '@sand/reactive'
import { DomNode } from '@sand/ui'
import type { Shell } from '@sand/ui-shell/contract'
import { menuTarget } from '@sand/web-client/web/contract'
import { useMemo } from 'react'
import type { ChatContext } from '../context'
import type { ThreadView } from '../contract'
import { threadActions } from './menu'

interface HeadParts {
  ctx: ChatContext
  shell: Shell
  view: ThreadView
  changes: Pulse
  id: string
}

export function Breadcrumb({ ctx, shell, view, changes, id }: HeadParts) {
  useSignal(changes.version)
  const thread = ctx.threads.get(id)
  const parent = thread?.info.parent
  const title = thread ? view.title(id) : ''
  const parentTitle = parent && view.title(parent)
  const { menu, popup, arrow } = useMemo(() => {
    const menu = ctx.kit.contextMenu()
    return { menu, popup: menu.view(), arrow: ctx.kit.icon('down', 14) }
  }, [ctx])
  const spec = () => ({ title, actions: threadActions(ctx, { shell, view }, id) })
  const attachMenu = menuTarget(menu.target(spec, event => menu.openBelow(event, spec)))
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2 text-sm text-neutral-500">
      {parent && (
        <span className="flex shrink-0 items-center gap-2">
          <button type="button" className="ui-touch-target flex max-w-32 shrink-0 cursor-pointer rounded-sm text-neutral-400 hover:text-neutral-100 md:max-w-40" title={`Back to ${parentTitle}`} onClick={() => view.open(parent)}>
            <span className="min-w-0 truncate text-sm font-medium text-neutral-200">{parentTitle}</span>
          </button>
          <span className="shrink-0">/</span>
        </span>
      )}
      <h1 className="flex min-w-0 flex-1 truncate text-sm font-semibold text-neutral-100">
        <button ref={attachMenu} type="button" title={title} aria-haspopup="menu" className="group flex max-w-full min-w-0 cursor-pointer items-center gap-1 rounded-sm">
          <span className="min-w-0 truncate">{title}</span>
          <span className="inline-flex shrink-0 text-neutral-500 group-hover:text-neutral-100"><DomNode node={arrow} /></span>
        </button>
      </h1>
      <DomNode node={popup} />
    </div>
  )
}
