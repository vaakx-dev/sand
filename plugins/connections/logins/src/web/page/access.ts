import type { AgentSummary } from '@sand/agents/contract'
import { derive, div, dynamicChild, show, type Derive, type Sig } from '@vaakx-dev/vrui'
import type { Login } from '../../contract'
import { task } from '../task'
import type { LoginPatch, PageParts } from './model'
import { rowProblem } from './parts'

const toggled = (list: string[], id: string) => (list.includes(id) ? list.filter(other => other !== id) : [...list, id])

const isShareable = (agent: AgentSummary) => agent.role === 'bot' || agent.role === 'project'

const botRows = ({ kit, agents }: PageParts, login: Derive<Login>, change: (patch: LoginPatch) => void) => {
  const listed = derive(() =>
    (agents() ?? [])
      .filter(isShareable)
      .sort((first, second) => first.created - second.created),
  )
  const state = derive(() => {
    const found = agents()
    if (!found) return 'unknown'
    return found.some(isShareable) ? 'some' : 'none'
  })
  const agentRow = (agent: Sig<AgentSummary>) =>
    kit.checkRow({
      title: () => agent.get().name,
      checked: () => login.get().bots.includes(agent.get().id),
      onToggle: () => change({ bots: toggled(login.get().bots, agent.get().id) }),
    })
  return dynamicChild(state, shown => {
    if (shown === 'unknown') return null
    return shown === 'some' ? kit.rowList(listed, agent => agent.id, agentRow) : kit.emptyState({ text: 'No bots yet.' })
  })
}

const threadRows = ({ kit, threads }: PageParts, login: Derive<Login>, change: (patch: LoginPatch) => void) => {
  const { quietButton, rowList, settingsRow, settingsSection } = kit
  const given = derive(() => login.get().threads)
  const threadRow = (thread: Sig<string>) =>
    settingsRow(
      { title: () => threads()?.get(thread.get())?.info.title || 'Untitled thread' },
      quietButton(
        { size: 'sm', onClick: () => change({ threads: login.get().threads.filter(other => other !== thread.get()) }) },
        'Remove',
      ),
    )
  return show(
    () => given.get().length > 0,
    () => settingsSection({ title: 'Threads it was given to' }, rowList(given, thread => thread, threadRow)),
  )
}

export const accessSections = (parts: PageParts, login: Derive<Login>) => {
  const { settingsRow, settingsSection, toggleSwitch } = parts.kit
  const work = task()
  const change = (patch: LoginPatch) => void work.run(() => parts.model.change(login.get().id, patch))
  return div(
    { class: 'contents' },
    settingsSection(
      { title: 'Bots that can use it' },
      settingsRow(
        { title: 'Ask me every time' },
        toggleSwitch({ on: () => login.get().ask, 'aria-label': 'Ask me every time', disabled: work.busy, onClick: () => change({ ask: !login.get().ask }) }),
      ),
      botRows(parts, login, change),
      rowProblem(parts.kit, work),
    ),
    threadRows(parts, login, change),
  )
}
