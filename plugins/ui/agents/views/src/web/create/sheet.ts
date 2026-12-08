import type { SavedFolder } from '@sand/folders/contract'
import type { SheetSpec } from '@sand/ui-shell/contract'
import { div, label as labelTag, show, sig, span, type Child } from '@vaakx-dev/vrui'
import type { CreateOptions, CreateRole, Parts } from '../parts'
import { folderChecklist } from '../profile/folders'

type TopCreateRole = 'bot' | 'project'

const ROLE_CHOICES: { value: TopCreateRole; label: string }[] = [
  { value: 'bot', label: 'Bot' },
  { value: 'project', label: 'Project' },
]

const TITLES: Record<CreateRole, string> = {
  bot: 'New bot',
  project: 'New project',
  internal: 'New internal agent',
}

const PROMPTS: Record<CreateRole, { label: string; placeholder: string }> = {
  bot: { label: 'What should it take care of?', placeholder: 'Plan my week and keep my inbox tidy.' },
  project: { label: 'What should this project work on?', placeholder: 'Ship the mobile onboarding flow and track open PRs.' },
  internal: { label: 'What should this internal agent handle?', placeholder: 'Review pull requests and summarize test failures.' },
}

function labelable(control: Child) {
  return control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement || control instanceof HTMLSelectElement
}

function sectionField(heading: Child, control: Child) {
  return (labelable(control) ? labelTag : div)(
    { class: 'flex min-w-0 flex-col gap-2' },
    span({ class: 'ui-section-head text-neutral-400' }, heading),
    control,
  )
}

function submitLabel(role: CreateRole) {
  if (role === 'project') return 'Create project'
  if (role === 'internal') return 'Create internal agent'
  return 'Create bot'
}

function newBotSheet(parts: Parts, options?: CreateOptions): SheetSpec {
  const { kit } = parts.ctx
  const lockedInternal = Boolean(options?.parent) || options?.role === 'internal'
  const role = sig<CreateRole>(lockedInternal ? 'internal' : (options?.role ?? 'bot'))
  const work = sig('')
  const name = sig('')
  const group = sig(options?.group ?? '')
  const folders = sig<string[]>([])
  const moreOpen = sig(Boolean(options?.group))
  const ready = () => Boolean(work.get().trim() || name.get().trim())

  const toggleFolder = (folderId: string) =>
    folders.update(current => (current.includes(folderId) ? current.filter(id => id !== folderId) : [...current, folderId]))

  const onAddedFolder = (folder: SavedFolder) =>
    folders.update(current => (current.includes(folder.id) ? current : [...current, folder.id]))

  const create = (close: () => void) => {
    const chosenRole = role.get()
    const trimmedName = name.get().trim()
    const trimmedGroup = group.get().trim()
    const selectedFolders = folders.get()
    const tempId = parts.store.startCreate(
      {
        role: chosenRole,
        ...(options?.parent && { parent: options.parent }),
        ...(trimmedName && { name: trimmedName }),
        ...(chosenRole !== 'internal' && trimmedGroup && { group: trimmedGroup }),
        ...(selectedFolders.length > 0 && { folders: selectedFolders }),
      },
      work.get().trim(),
    )
    close()
    parts.open(tempId)
  }

  return {
    label: () => TITLES[role.get()],
    title: () => TITLES[role.get()],
    body: () =>
      div(
        { class: 'flex flex-col gap-5 pt-2' },
        show(
          () => !lockedInternal,
          () =>
            sectionField(
              'Type',
              kit.segmented<TopCreateRole>(
                ROLE_CHOICES,
                () => (role.get() === 'project' ? 'project' : 'bot'),
                next => role.set(next),
                { label: 'Type', fill: true },
              ),
            ),
        ),
        sectionField(
          () => PROMPTS[role.get()].label,
          kit.textArea({
            bindValue: work,
            rows: 3,
            maxLength: 20_000,
            placeholder: () => PROMPTS[role.get()].placeholder,
            onMount: node => node.focus(),
          }),
        ),
        sectionField('Name', kit.textInput({ bindValue: name, maxLength: 60, placeholder: 'Optional' })),
        div(
          { class: 'sm:hidden' },
          kit.quietButton(
            {
              size: 'md',
              surface: 'group',
              class: 'w-full justify-between touch:h-10',
              'aria-expanded': () => String(moreOpen.get()),
              onClick: moreOpen.toggle(),
            },
            'More options',
            kit.chevron(() => moreOpen.get()),
          ),
        ),
        div(
          { class: () => [moreOpen.get() ? 'flex' : 'hidden sm:flex', 'flex-col gap-5'] },
          show(
            () => role.get() !== 'internal',
            () => sectionField('Sidebar folder', kit.textInput({ bindValue: group, maxLength: 60, placeholder: 'Optional' })),
          ),
          sectionField(
            'Saved folders',
            folderChecklist(parts, { selected: () => folders.get(), toggle: toggleFolder, onAdded: onAddedFolder }),
          ),
        ),
      ),
    foot: close =>
      kit.primaryAction({ class: 'ui-control ui-sheet-primary w-full', disabled: () => !ready(), onClick: () => create(close) }, () =>
        submitLabel(role.get()),
      ),
  }
}

export { newBotSheet }
