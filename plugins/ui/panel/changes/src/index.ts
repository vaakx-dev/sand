import { wire } from '@sand/devices-contract'
import { diffView } from '@sand/git-diff-view/contract'
import { pullOpened } from '@sand/github/contract'
import { panel } from '@sand/panel/contract'
import { toastsOf } from '@sand/toasts/contract'
import { kit } from '@sand/ui-kit/contract'
import type { Subject } from '@sand/ui-shell/contract'
import { threads } from '@sand/web-client/contract'
import { type Sig, untrack } from '@vaakx-dev/vrui'
import { definePlugin } from 'drydock'
import type { ActionId, GitFacts } from './actions'
import type { Failure } from './header'
import { liveChanges } from './live'
import { gitModel } from './model'
import { stepsFor } from './steps'
import { changesView } from './view'

const ID = 'changes'
const LABEL = 'Changes'
const ICON = 'file-diff'

export default definePlugin({
  name: 'panel-changes',
  description: "The Details panel's Changes tab: branch, git status and actions, and each changed file's patch",
  inject: { panel, diffView, wire, kit },
  apply(ctx) {
    const changesOf = liveChanges(ctx, ctx.wire)
    const git = gitModel(ctx, ctx.wire)
    const notices = toastsOf(ctx)

    const titleOf = ({ session }: Subject, { local }: GitFacts) =>
      ctx.get(threads)?.get(session)?.info.title.trim() || (local.branch ? `Changes on ${local.branch}` : 'Changes')

    const report = (id: ActionId, title: string, error: unknown) => {
      notices.error(title, error, { id: `panel-changes:${id}` })
    }

    const run = (subject: () => Subject, busy: Sig<string | undefined>) => async (id: ActionId, failure: Failure) => {
      const current = untrack(subject)
      const facts = untrack(() => git.factsOf(current))
      const { session, device, cwd } = current
      if (!facts || !cwd) return
      const step = stepsFor({
        wire: ctx.wire,
        place: { session, device, cwd },
        facts,
        title: titleOf(current, facts),
        opened: pull => {
          if (facts.local.branch) git.opened({ device, cwd, branch: facts.local.branch }, pull)
          ctx.emit(pullOpened, session, pull)
          ctx.kit.openTab(pull.url)
        },
        open: ctx.kit.openTab,
      })[id]
      busy.set(step.busy)
      try {
        const done = await step.run()
        notices.show({ tone: 'success', ...done })
      } catch (error) {
        if (failure === 'raise') throw error
        report(id, step.failed, error)
      } finally {
        busy.set(undefined)
      }
    }

    const header = { factsOf: git.factsOf, renew: git.renew, run }

    ctx.effect(() =>
      ctx.panel.tab({
        id: ID,
        label: LABEL,
        icon: ICON,
        order: 30,
        shows: subject => !subject.draft && (git.factsOf(subject) !== undefined || (changesOf(subject)?.files.length ?? 0) > 0),
        render: subject => changesView({ kit: ctx.kit, diffView: ctx.diffView, changesOf, header }, subject),
      }),
    )
  },
})
