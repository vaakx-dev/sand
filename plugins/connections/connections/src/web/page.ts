import { wire, wireHello } from '@sand/devices-contract'
import { settingMark } from '@sand/settings/contract'
import { kit, type Kit } from '@sand/ui-kit/contract'
import { div, dynamicChild, show, span, type Sig } from '@vaakx-dev/vrui'
import type { Context } from 'drydock'
import { connectionFlowWire, connectionsWire, type Account, type ConnectionState, type KindInfo } from '../contract'
import { connectPanel } from './connect'
import { connectionsModel, type ConnectionsModel } from './model'

const detailOf = (account: Account, kinds: KindInfo[]) => {
  const kind = kinds.find(item => item.id === account.kind)?.label ?? account.kind
  if (account.problem) return `${kind} · ${account.problem}`
  return account.readOnly ? `${kind} · Read only` : kind
}

const accountRow = (kit: Kit, model: ConnectionsModel, account: Sig<Account>) => {
  const { primaryAction, secondaryAction, settingsRow, toneText } = kit
  return settingsRow(
    {
      title: account.map(value => value.name),
      detail: span({ class: () => (account.get().problem ? toneText.danger : undefined) }, () => detailOf(account.get(), model.state.get()?.kinds ?? [])),
    },
    show(
      () => !!account.get().problem,
      () => primaryAction({ size: 'sm', onClick: () => model.reconnect(account.get()) }, 'Reconnect'),
    ),
    secondaryAction({ size: 'sm', disabled: () => model.busy.get(), onClick: () => void model.remove(account.get().id) }, 'Disconnect'),
  )
}

const kindRow = (kit: Kit, model: ConnectionsModel, kind: Sig<KindInfo>) => {
  const { rowDetail, secondaryAction, settingsRow } = kit
  const opened = () => model.open.get() === kind.get().id
  return div(
    { class: 'contents' },
    settingsRow(
      { title: kind.map(value => value.label) },
      show(
        () => !opened(),
        () => secondaryAction({ size: 'sm', onClick: () => model.choose(kind.get().id) }, 'Connect'),
      ),
    ),
    show(opened, () =>
      rowDetail(
        dynamicChild(
          kind.map(value => `${value.method}:${value.client}`),
          () => connectPanel(kit, model, kind.get()),
        ),
      ),
    ),
  )
}

const content = (kit: Kit, model: ConnectionsModel, state: Sig<ConnectionState | undefined>) => {
  const { emptyState, errorText, rowList, settingsSection } = kit
  const accounts = state.map(value => value?.accounts ?? [])
  const kinds = state.map(value => (value?.kinds ?? []).toSorted((a, b) => a.label.localeCompare(b.label)))
  return div(
    { class: 'contents' },
    show(
      () => accounts.get().length > 0,
      () => settingsSection({ title: 'Accounts' }, rowList(accounts, account => account.id, account => accountRow(kit, model, account))),
    ),
    show(
      () => !model.open.get() && !!model.error.get(),
      () => errorText(() => model.error.get()),
    ),
    dynamicChild(
      kinds.map(list => list.length > 0),
      any =>
        any
          ? settingsSection({ ...settingMark('connect'), title: 'Connect' }, rowList(kinds, kind => kind.id, kind => kindRow(kit, model, kind)))
          : emptyState({ text: 'Nothing to connect. Turn on Calendar in Settings → Add-ons.' }),
    ),
  )
}

export const connectionsPage = (kit: Kit, model: ConnectionsModel) =>
  div(
    { class: 'flex flex-col gap-6' },
    dynamicChild(
      model.state.map(value => value === undefined),
      loading => (loading ? kit.loadingState() : content(kit, model, model.state)),
    ),
  )

export const openConnectionsPage = (ctx: Context<{ wire: typeof wire; kit: typeof kit }>) => {
  const model = connectionsModel(ctx.wire)
  const load = () => model.load().catch((error: unknown) => ctx.report(error))
  ctx.on(wireHello, () => void load())
  if (ctx.wire.ready()) void load()
  ctx.effect(() => ctx.wire.on(connectionsWire, value => model.state.set(value)))
  ctx.effect(() => ctx.wire.on(connectionFlowWire, model.ended))
  ctx.effect(() => model.cancel)
  return () => connectionsPage(ctx.kit, model)
}
