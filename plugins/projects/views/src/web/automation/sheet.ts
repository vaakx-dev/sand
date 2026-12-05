import type { ProjectJob } from '@sand/projects/contract'
import type { SheetSpec } from '@sand/ui-shell/contract'
import { errorMessage } from '@sand/util'
import { div, show, sig } from '@vaakx-dev/vrui'
import type { Parts } from '../parts'

const TITLE_LIMIT = 80

const GOAL_LIMIT = 1000

const jobSheet = (parts: Parts, agentId: string, editing?: ProjectJob): SheetSpec => {
  const { kit } = parts.ctx
  const title = sig(editing?.title ?? '')
  const goal = sig(editing?.goal ?? '')
  const saving = sig(false)
  const failure = sig('')
  const ready = () => Boolean(title.get().trim()) && !saving.get()

  const persist = () => {
    const trimmedTitle = title.get().trim()
    const trimmedGoal = goal.get().trim()
    if (editing) {
      return parts.store.updateJob(agentId, { id: editing.id, title: trimmedTitle, goal: trimmedGoal })
    }
    return parts.store.createJob({ agentId, title: trimmedTitle, ...(trimmedGoal && { goal: trimmedGoal }) })
  }

  const save = async (close: () => void) => {
    saving.set(true)
    failure.set('')
    try {
      await persist()
      close()
    } catch (error) {
      failure.set(errorMessage(error))
    } finally {
      saving.set(false)
    }
  }

  const heading = editing ? 'Edit job' : 'New job'

  return {
    label: editing ? `Edit ${editing.title}` : heading,
    title: heading,
    body: () =>
      div(
        { class: 'flex flex-col gap-4 pt-2' },
        kit.field(
          { label: 'Title' },
          kit.textInput({ bindValue: title, maxLength: TITLE_LIMIT, placeholder: 'Keep CI green', onMount: node => node.focus() }),
        ),
        kit.field(
          { label: 'Goal' },
          kit.textArea({
            bindValue: goal,
            rows: 3,
            maxLength: GOAL_LIMIT,
            placeholder: 'Watch failed checks on main and propose fixes.',
          }),
        ),
        show(
          () => Boolean(failure.get()),
          () => kit.errorText(() => failure.get()),
        ),
      ),
    foot: close =>
      kit.primaryAction({ class: 'w-full', disabled: () => !ready(), onClick: () => void save(close) }, () => {
        if (saving.get()) return 'Saving…'
        return editing ? 'Save' : 'Create job'
      }),
  }
}

export { jobSheet }
