import { composer, type Composer } from '@sand/composer/contract'
import { modelTargets } from '@sand/model-panel/contract'
import { pulse, sig } from '@sand/reactive'
import { shell, type Subject } from '@sand/ui-shell/contract'
import { draftStarted, projects, projectsChange, threadRouteKind, threadSelect, threadsChange } from '@sand/web-client/contract'
import { definePlugin } from 'drydock'
import { inject } from './context'
import { draftRoute, threadOwners, threadView, waitLines } from './contract'
import { mergedCheck } from './live/merged'
import { threadRoutes } from './route'
import { followStart } from './route/select'
import { threadScreens } from './screens'
import { threadViewService } from './service'
import { createWaitLines } from './wait'
export default definePlugin({
  name: 'chat',
  description: 'The thread chat: a thread transcript with "Worked for" turns, branches, waiting messages and scrolling that keeps your place',
  inject,
  apply(ctx) {
    const changes = pulse(ctx, [threadsChange, threadSelect, projectsChange], [projects, threadOwners])
    const merged = mergedCheck(ctx)
    const dock = sig<Composer | undefined>(undefined)
    const screens = threadScreens(ctx, dock)
    const placeholder = () => {
      changes.version.get()
      const current = ctx.threads.current()
      return current && merged(current) ? 'Ask a follow-up' : undefined
    }
    ctx.watch(composer, found => {
      dock.set(found)
      return found?.placeholder(placeholder)
    })
    ctx.provide(waitLines, createWaitLines())
    const view = threadViewService(ctx, screens)
    ctx.provide(threadView, view)
    ctx.watch(shell, found => found && threadRoutes(ctx, found, { screens, view, changes }))
    ctx.watch(shell, found => {
      let previous: Subject | undefined
      return found?.subject(({ kind, id }) => {
        if (!id || (kind !== threadRouteKind && kind !== draftRoute)) return
        changes.version.get()
        const draft = kind === draftRoute
        const source = draft ? ctx.threads.drafting() : ctx.threads.get(id)
        if (!source || source.id !== id) return
        const { device } = source
        const cwd = ('info' in source ? source.info.cwd : source.cwd) || undefined
        if (previous?.session === id && previous.device === device && previous.cwd === cwd && Boolean(previous.draft) === draft) return previous
        previous = { session: id, device, ...(cwd && { cwd }), ...(draft && { draft: true }) }
        return previous
      })
    })
    ctx.watch(modelTargets, targets =>
      targets?.source(({ session }) => {
        changes.version.get()
        const found = dock.get()
        const open = ctx.threads.current()?.id ?? ctx.threads.drafting()?.id
        return found && open === session ? { settings: found.settings, choose: found.choose, running: () => ctx.threads.current()?.running ?? false } : undefined
      }),
    )
    ctx.on(draftStarted, (draft, thread) => {
      const found = ctx.get(shell)
      if (found) followStart(found, draft, thread)
    })
  },
})
