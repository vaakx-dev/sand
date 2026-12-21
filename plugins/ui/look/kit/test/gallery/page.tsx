import { sig } from '@sand/reactive'
import { kit } from '../../src/kit'
import { mount } from '../../src/pages/entry'

const branchItem = () =>
  kit.workRow(
    { surface: 'raised', onClick: () => {} },
    kit.rowBody(() => ({
      id: 'clashes',
      label: 'Ignore landed work clashes',
      status: 'running',
      at: Date.now() - 60_000,
      place: { label: 'harbor-tide-tables', mark: () => kit.projectIcon('harbor-tide-tables', {}, 14) },
      trail: () => [kit.branchMeta('fix/harbor-tide-tables-on-small-screens')],
    })),
  )

const menuSample = () => {
  const menu = kit.contextMenu()
  const deleted = sig(false)
  const spec = () => ({
    title: 'Fix the flaky cache test',
    actions: [
      { id: 'pin', label: 'Pin', icon: 'pin', quick: true, run: () => {} },
      { id: 'rename', label: 'Rename', icon: 'pencil', quick: true, run: () => {} },
      { id: 'share', label: 'Share', icon: 'link', quick: true, run: () => {} },
      { id: 'copy', label: 'Copy link', icon: 'copy', run: () => {} },
      { id: 'fork', label: 'Fork thread', run: () => {} },
      {
        id: 'move', label: 'Move to project', icon: 'folder', run: () => {},
        choices: ['Harbor tide tables', 'Station summaries', 'Coastal rainfall outlook', 'A-folder-name-without-whitespace-longer-than-the-menu-viewport', 'Weekend reports'].map(label => ({ id: label, label, run: () => {} })),
      },
      { id: 'archive', label: 'Archive', icon: 'archive', run: () => {} },
      { id: 'delete', label: 'Delete', icon: 'trash', group: 'danger', danger: true, confirm: 'Delete this thread?', run: () => deleted.set(true) },
    ],
  })
  return kit.settingsRow({ ...menu.target(spec), title: () => deleted.get() ? 'Thread deleted' : 'Fix the flaky cache test' }, menu.button(spec), menu.view())
}

const enabled = sig(false)
const name = sig('')
mount(
  document.body,
  <div className="mx-auto flex w-full max-w-xl flex-col gap-4 p-4">
    {kit.barTitle('Kit')}
    <section aria-label="Work row">
      {kit.workRow(
        { surface: 'raised' },
        kit.rowBody(() => ({ id: 'export', label: 'Export tide tables', trail: () => [kit.badge('success', '#214')] })),
      )}
      {kit.listRow({ title: 'Check the tide chart', trail: '12m' })}
    </section>
    <section aria-label="Menus">
      {menuSample()}
      {kit.dropdown({ trigger: press => kit.quietButton(press, 'Waiting'), items: () => [branchItem()], width: '20rem' })}
    </section>
    <section aria-label="Settings">
      {kit.settingsSection(
        { title: 'Details' },
        kit.settingsRow({ title: 'Publish' }, kit.toggleSwitch({ on: enabled, onClick: enabled.toggle(), 'aria-label': 'Publish' })),
        kit.settingsRow({ title: 'Name' }, kit.textInput({ bindValue: name, 'aria-label': 'Name' })),
        kit.settingsRow({ title: name }, kit.primaryAction({ disabled: () => !enabled.get() || !name.get() }, 'Save')),
      )}
    </section>
    <section aria-label="Notices">
      {kit.banner({ tone: 'warning', title: 'This device is offline.', actions: [kit.secondaryAction({ size: 'sm' }, 'Retry')] })}
      {kit.codeBlock({ copy: () => 'bun run check' }, 'bun run check')}
    </section>
  </div>,
)
