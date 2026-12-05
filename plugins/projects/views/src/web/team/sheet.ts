import type { ProjectAgentSummary } from '@sand/projects/contract'
import type { SheetSpec } from '@sand/ui-shell/contract'
import { errorMessage } from '@sand/util'
import { div, show, sig } from '@vaakx-dev/vrui'
import type { Parts } from '../parts'

const NAME_LIMIT = 60

const DOMAIN_LIMIT = 240

const parseBudget = (raw: string): { valid: true; value?: number } | { valid: false } => {
  const trimmed = raw.trim()
  if (!trimmed) return { valid: true, value: undefined }
  const parsed = Number(trimmed)
  if (!Number.isFinite(parsed) || parsed <= 0) return { valid: false }
  return { valid: true, value: parsed }
}

const teamSheet = (parts: Parts, projectId: string, editing?: ProjectAgentSummary): SheetSpec => {
  const { kit } = parts.ctx
  const name = sig(editing?.name ?? '')
  const domain = sig(editing?.domain ?? '')
  const budget = sig(editing?.budget !== undefined ? String(editing.budget) : '')
  const saving = sig(false)
  const failure = sig('')

  const ready = () => Boolean(name.get().trim()) && parseBudget(budget.get()).valid && !saving.get()

  const persist = () => {
    const parsedBudget = parseBudget(budget.get())
    if (!parsedBudget.valid) return Promise.reject(new Error('Budget must be a positive number.'))
    const trimmedName = name.get().trim()
    const trimmedDomain = domain.get().trim()
    if (editing) {
      return parts.store.updateAgent({
        id: editing.id,
        name: trimmedName,
        domain: trimmedDomain,
        budget: parsedBudget.value ?? null,
      })
    }
    return parts.store.createTeam({
      projectId,
      name: trimmedName,
      ...(trimmedDomain && { domain: trimmedDomain }),
      ...(parsedBudget.value !== undefined && { budget: parsedBudget.value }),
    })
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

  const title = editing ? (editing.role === 'lead' ? 'Edit project lead' : 'Edit team lead') : 'Add team lead'

  return {
    label: title,
    title,
    body: () =>
      div(
        { class: 'flex flex-col gap-4 pt-2' },
        kit.field(
          { label: 'Name' },
          kit.textInput({ bindValue: name, maxLength: NAME_LIMIT, placeholder: 'Frontend', onMount: node => node.focus() }),
        ),
        kit.field(
          { label: 'Domain' },
          kit.textArea({
            bindValue: domain,
            rows: 2,
            maxLength: DOMAIN_LIMIT,
            placeholder: 'UI components, styling, and browser tests.',
          }),
        ),
        kit.field(
          { label: 'Budget (USD, optional)' },
          kit.textInput({ bindValue: budget, type: 'number', min: '0', step: '0.5', placeholder: 'No limit' }),
        ),
        show(
          () => Boolean(failure.get()),
          () => kit.errorText(() => failure.get()),
        ),
      ),
    foot: close =>
      kit.primaryAction({ class: 'w-full', disabled: () => !ready(), onClick: () => void save(close) }, () => {
        if (saving.get()) return 'Saving…'
        return editing ? 'Save' : 'Add team lead'
      }),
  }
}

export { teamSheet }
