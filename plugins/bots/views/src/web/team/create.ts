import { domainLimit } from '@sand/bots/contract'
import type { SheetSpec } from '@sand/ui-shell/contract'
import { errorMessage } from '@sand/util'
import { div, show, sig } from '@vaakx-dev/vrui'
import type { Parts } from '../parts'
import { modelField, UNSET_SETTINGS } from '../profile/model'

const NAME_LIMIT = 60

export const newMemberSheet = (parts: Parts, lead: string): SheetSpec => {
  const { kit } = parts.ctx
  const name = sig('')
  const domain = sig('')
  const settings = sig(UNSET_SETTINGS)
  const creating = sig(false)
  const failure = sig('')
  const ready = () => Boolean(name.get().trim()) && !creating.get()

  const create = async (close: () => void) => {
    creating.set(true)
    failure.set('')
    try {
      const member = await parts.store.create({ name: name.get().trim(), parent: lead, domain: domain.get().trim(), ...settings.get() })
      close()
      parts.open(member.id)
    } catch (error) {
      failure.set(errorMessage(error))
    } finally {
      creating.set(false)
    }
  }

  return {
    label: 'New Team Lead',
    title: 'New Team Lead',
    body: () =>
      div(
        { class: 'flex flex-col gap-4 pt-2' },
        kit.field({ label: 'Name' }, kit.textInput({ bindValue: name, maxLength: NAME_LIMIT, onMount: node => node.focus() })),
        kit.field({ label: 'Domain' }, kit.textArea({ bindValue: domain, rows: 2, maxLength: domainLimit })),
        modelField(parts, () => settings.get(), patch => settings.update(current => ({ ...current, ...patch }))),
        show(
          () => Boolean(failure.get()),
          () => kit.errorText(() => failure.get()),
        ),
      ),
    foot: close => kit.primaryAction({ class: 'w-full', disabled: () => !ready(), onClick: () => void create(close) }, () => (creating.get() ? 'Creating…' : 'Create')),
  }
}
