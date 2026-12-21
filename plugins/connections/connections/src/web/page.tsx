import type { kit, Kit } from '@sand/ui-kit/contract'
import { wire, wireHello } from '@sand/devices-contract'
import { settingMark } from '@sand/settings/contract'
import { DeviceSection, DeviceRow } from '@sand/device-screen/web'
import { useSignal } from '@sand/reactive'
import { Button } from '@sand/ui'
import { Fragment } from 'react'
import type { Context } from 'drydock'
import { connectionFlowWire, connectionsWire, type Account, type KindInfo } from '../contract'
import { ConnectPanel } from './connect'
import { connectionsModel, type ConnectionsModel } from './model'

const detailOf = (account: Account, kinds: KindInfo[]) => {
  const kind = kinds.find(item => item.id === account.kind)?.label ?? account.kind
  if (account.problem) return `${kind} · ${account.problem}`
  return account.readOnly ? `${kind} · Read only` : kind
}

function Connections({ model, kit }: { model: ConnectionsModel; kit: Kit }) {
  const state = useSignal(model.state)
  const open = useSignal(model.open)
  const error = useSignal(model.error)
  const busy = useSignal(model.busy)
  if (!state) return <div role="status">Loading…</div>
  const kinds = state.kinds.toSorted((a, b) => a.label.localeCompare(b.label))
  return (
    <div className="flex flex-col gap-6">
      {state.accounts.length > 0 && (
        <DeviceSection title="Accounts">
          {state.accounts.map(account => (
            <DeviceRow
              key={account.id}
              title={account.name}
              detail={<span className={account.problem ? 'text-danger-400' : undefined}>{detailOf(account, kinds)}</span>}
            >
              {account.problem && (
                <Button size="sm" variant="primary" onClick={() => model.reconnect(account)}>
                  Reconnect
                </Button>
              )}
              {kit.confirmButton({
                disabled: () => busy,
                action: {
                  id: 'disconnect', label: 'Disconnect', danger: true,
                  confirm: `Disconnect ${account.name}?`,
                  run: () => model.remove(account.id),
                },
              })}
            </DeviceRow>
          ))}
        </DeviceSection>
      )}
      {!open && error && (
        <p role="alert" className="text-danger-400">
          {error}
        </p>
      )}
      {kinds.length ? (
        <DeviceSection title="Connect" {...settingMark('connect')}>
          {kinds.map(kind => (
            <Fragment key={kind.id}>
              <DeviceRow title={kind.label}>
                {open !== kind.id && (
                  <Button size="sm" onClick={() => model.choose(kind.id)}>
                    Connect
                  </Button>
                )}
              </DeviceRow>
              {open === kind.id && (
                <div className="flex min-w-0 flex-col gap-2 px-3 pb-2">
                  <ConnectPanel key={`${kind.method}:${kind.client}`} kind={kind} model={model} />
                </div>
              )}
            </Fragment>
          ))}
        </DeviceSection>
      ) : (
        <p>Nothing to connect. Turn on Calendar in Settings → Add-ons.</p>
      )}
    </div>
  )
}

export const openConnectionsPage = (ctx: Context<{ wire: typeof wire; kit: typeof kit }>) => {
  const model = connectionsModel(ctx.wire)
  const load = () => model.load().catch((error: unknown) => ctx.report(error))
  ctx.on(wireHello, () => void load())
  if (ctx.wire.ready()) void load()
  ctx.effect(() => ctx.wire.on(connectionsWire, value => model.state.set(value)))
  ctx.effect(() => ctx.wire.on(connectionFlowWire, model.ended))
  ctx.effect(() => model.cancel)
  return () => <Connections model={model} kit={ctx.kit} />
}
