import { untrack, type Pulse } from '@sand/reactive'
import type { Route, Screen, Shell } from '@sand/ui-shell/contract'
import { threadRouteKind } from '@sand/web-client/contract'
import { useLayoutEffect } from 'react'
import type { Dispose } from 'drydock'
import type { ChatContext } from '../context'
import { draftRoute, type ThreadView } from '../contract'
import { DraftHead } from '../head/draft'
import { Breadcrumb } from '../head/view'
import type { ThreadScreens } from '../screens'

function Redirect({ shell, to }: { shell: Shell; to: Route }) {
  useLayoutEffect(() => {
    shell.open(to, { replace: true })
  }, [shell, to])
  return null
}

const movedScreen = (shell: Shell, to: Route): Screen => ({
  head: () => null,
  main: () => <Redirect shell={shell} to={to} />,
})

interface RouteParts {
  screens: ThreadScreens
  view: ThreadView
  changes: Pulse
}

export const threadRoutes = (ctx: ChatContext, shell: Shell, { screens, view, changes }: RouteParts): Dispose => {
  const threadScreen = (route: () => Route): Screen => {
    const id = untrack(route).id ?? ''
    const shown = view.route(id)
    if (shown.kind !== threadRouteKind) return movedScreen(shell, shown)
    return {
      head: () => <Breadcrumb ctx={ctx} shell={shell} view={view} changes={changes} id={id} />,
      main: () => screens.thread(id),
    }
  }
  const draftScreen = (route: () => Route): Screen => ({
    head: () => <DraftHead ctx={ctx} changes={changes} />,
    main: () => screens.draft(untrack(route)),
  })
  const routes = [
    shell.route({
      kind: threadRouteKind,
      render: threadScreen,
      prefetch: route => {
        if (route.id) void ctx.threads.load(route.id)
      },
    }),
    shell.route({ kind: draftRoute, lands: true, render: draftScreen }),
  ]
  return () => {
    for (const off of routes) void off()
  }
}
