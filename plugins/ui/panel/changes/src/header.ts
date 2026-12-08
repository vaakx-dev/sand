import type { Kit, MenuSpec } from '@sand/ui-kit/contract'
import type { MenuAction, Subject } from '@sand/ui-shell/contract'
import { div, dynamicChild, onInterval, show, sig, type Sig, untrack } from '@vaakx-dev/vrui'
import { type Action, type ActionId, actionsFor, type GitFacts, nextAction, stateText } from './actions'

type Failure = 'report' | 'raise'

interface HeaderModel {
  factsOf(subject: Subject): GitFacts | undefined
  renew(place: { device: string; cwd: string }): void
  run(subject: () => Subject, busy: Sig<string | undefined>): (id: ActionId, failure: Failure) => Promise<void>
}

interface ActionRowModel {
  actions(): Action[]
  label(): string
  end(): string
  busy(): boolean
  run(id: ActionId, failure: Failure): Promise<void>
}

const RENEW_MS = 2 * 60_000

const discardAction = (model: ActionRowModel, label: string): MenuAction => ({
  id: 'discard',
  label,
  group: 'discard',
  danger: true,
  confirm: "Discard every uncommitted change in this folder, new files too? This can't be undone.",
  run: () => model.run('discard', 'raise'),
})

const menuAction = (model: ActionRowModel, action: Action): MenuAction =>
  action.id === 'discard' ? discardAction(model, action.label) : { id: action.id, label: action.label, run: () => model.run(action.id, 'report') }

const menuSpec = (model: ActionRowModel): MenuSpec => ({
  title: model.label(),
  actions: model.actions().map(action => menuAction(model, action)),
})

function actionRow(kit: Kit, model: ActionRowModel) {
  const menu = kit.contextMenu()
  const spec = () => menuSpec(model)
  const item = (props: Omit<Parameters<Kit['cardItem']>[0], 'lead'>) =>
    kit.cardItem({ ...props, class: 'ui-row', lead: kit.icon('commit', 'sm'), end: model.end }, model.label)
  return div(
    { class: 'flex min-w-0 flex-col' },
    dynamicChild(
      () => model.actions().length > 0 && !model.busy(),
      open => (open ? item({ ...menu.target(spec, event => menu.openBelow(event, spec)), 'aria-haspopup': 'menu', menu: true }) : item({})),
    ),
    menu.view(),
  )
}

function branchBase(facts: GitFacts | undefined) {
  const local = facts?.local
  return local?.defaultBranch && !local.isDefault ? `from ${local.defaultBranch}` : ''
}

function gitHeader(kit: Kit, model: HeaderModel, subject: () => Subject) {
  const busy = sig<string | undefined>(undefined)
  const facts = () => model.factsOf(subject())
  const actions = () => {
    const found = facts()
    return found ? actionsFor(found) : []
  }
  const renew = () => {
    const { device, cwd } = untrack(subject)
    if (cwd) model.renew({ device, cwd })
  }
  renew()
  onInterval(renew, RENEW_MS)

  return show(
    () => facts() !== undefined,
    () =>
      div(
        { 'data-part': 'git-header', class: 'flex shrink-0 flex-col border-b border-neutral-800 px-1.5 py-1.5' },
        show(
          () => facts()?.local.branch !== undefined,
          () =>
            kit.cardItem(
              { lead: kit.icon('branch', 'sm'), mono: true, end: () => branchBase(facts()) },
              () => facts()?.local.branch ?? '',
            ),
        ),
        actionRow(kit, {
          actions,
          label: () => busy.get() ?? nextAction(actions())?.label ?? 'Nothing to commit',
          end: () => {
            const found = facts()
            return found ? stateText(found) : ''
          },
          busy: () => busy.get() !== undefined,
          run: model.run(subject, busy),
        }),
      ),
  )
}

export { gitHeader, type Failure, type HeaderModel }
