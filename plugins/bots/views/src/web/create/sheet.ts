import type { SavedFolder } from '@sand/folders/contract'
import type { SheetSpec } from '@sand/ui-shell/contract'
import { errorMessage } from '@sand/util'
import { div, show, sig } from '@vaakx-dev/vrui'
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

function submitLabel(role: CreateRole, creating: boolean) {
  if (creating) return 'Creating…'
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
  const creating = sig(false)
  const failure = sig('')
  const ready = () => Boolean(work.get().trim() || name.get().trim()) && !creating.get()

  const toggleFolder = (folderId: string) =>
    folders.update(current => (current.includes(folderId) ? current.filter(id => id !== folderId) : [...current, folderId]))

  const onAddedFolder = (folder: SavedFolder) =>
    folders.update(current => (current.includes(folder.id) ? current : [...current, folder.id]))

  const create = async (close: () => void) => {
    creating.set(true)
    failure.set('')
    try {
      const chosenRole = role.get()
      const trimmedName = name.get().trim()
      const trimmedGroup = group.get().trim()
      const selectedFolders = folders.get()
      const agent = await parts.store.create({
        role: chosenRole,
        ...(options?.parent && { parent: options.parent }),
        ...(trimmedName && { name: trimmedName }),
        ...(chosenRole !== 'internal' && trimmedGroup && { group: trimmedGroup }),
        ...(selectedFolders.length > 0 && { folders: selectedFolders }),
      })
      const prompt = work.get().trim()
      if (prompt) {
        await parts.store.send({ agentId: agent.id, prompt, clientRequestId: crypto.randomUUID() })
      }
      close()
      parts.open(agent.id)
    } catch (error) {
      failure.set(errorMessage(error))
    } finally {
      creating.set(false)
    }
  }

  return {
    label: () => TITLES[role.get()],
    title: () => TITLES[role.get()],
    body: () =>
      div(
        { class: 'flex flex-col gap-4 pt-2' },
        show(
          () => !lockedInternal,
          () =>
            kit.field(
              { label: 'Type' },
              kit.segmented<TopCreateRole>(
                ROLE_CHOICES,
                () => (role.get() === 'project' ? 'project' : 'bot'),
                next => role.set(next),
                { label: 'Type' },
              ),
            ),
        ),
        kit.field(
          { label: () => PROMPTS[role.get()].label },
          kit.textArea({
            bindValue: work,
            rows: 3,
            maxLength: 20_000,
            placeholder: () => PROMPTS[role.get()].placeholder,
            onMount: node => node.focus(),
          }),
        ),
        kit.field({ label: 'Name' }, kit.textInput({ bindValue: name, maxLength: 60, placeholder: 'Optional' })),
        show(
          () => role.get() !== 'internal',
          () => kit.field({ label: 'Sidebar folder' }, kit.textInput({ bindValue: group, maxLength: 60, placeholder: 'Optional' })),
        ),
        kit.pageSection({ title: 'Saved folders' }, folderChecklist(parts, { selected: () => folders.get(), toggle: toggleFolder, onAdded: onAddedFolder })),
        show(
          () => Boolean(failure.get()),
          () => kit.errorText(() => failure.get()),
        ),
      ),
    foot: close =>
      kit.primaryAction({ class: 'w-full', disabled: () => !ready(), onClick: () => void create(close) }, () =>
        submitLabel(role.get(), creating.get()),
      ),
  }
}

export { newBotSheet }
