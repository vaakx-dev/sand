import { When, slot, Watch, reactView } from '@sand/web-client/web/contract'
import { settingMark } from '@sand/settings/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { sig } from '@sand/reactive'
import type { AddonSource } from '../contract'
import { sourcesItem } from './items'
import { busy, working } from './rows'
import type { FeatureStore } from './store'

const TRUST = 'Add-ons run with full access to this PC. Add only sources you trust.'

const sourceDetail = ({ removable, error }: AddonSource) => error ?? (removable ? 'Added by you' : "sand's own add-ons")

const removeSourceButton = (kit: Kit, store: FeatureStore, { id, label }: AddonSource) => {
  const action = {
    id: 'remove',
    label: `Remove ${label}`,
    icon: 'trash',
    danger: true,
    confirm: `Add-ons you installed from ${label} stay, but get no updates.`,
    run: () => store.removeSource(id),
  }
  return kit.iconButton(
    { title: 'Remove', 'aria-label': `Remove ${label}`, disabled: () => busy(store), onClick: (event: MouseEvent) => kit.confirm(event)(action) },
    kit.icon('trash'),
  )
}

const sourceRow = (kit: Kit, store: FeatureStore, source: AddonSource) =>
  kit.settingsRow(
    { title: source.label, detail: sourceDetail(source) },
    working(kit, store, source.id),
    source.removable ? removeSourceButton(kit, store, source) : null,
  )

const addForm = (kit: Kit, store: FeatureStore) => {
  const open = sig(false)
  const address = sig('')
  const submit = async () => {
    if (!address.get().trim()) return
    if (!(await store.addSource(address.get()))) return
    address.set('')
    open.set(false)
  }
  const form = () =>
    reactView(
      <div className="flex flex-col gap-3 pb-3">
        {slot(
          kit.field(
            { label: 'GitHub repository or add-on server' },
            kit.textInput({
              placeholder: 'owner/repo or addons.example.org',
              bindValue: address,
              onMount: node => node.focus(),
              onKeyDown: (event: KeyboardEvent) => event.key === 'Enter' && void submit(),
            }),
          ),
        )}
        <p className="text-xs text-neutral-500">{slot(TRUST)}</p>
        <div className="flex items-center gap-2">
          {slot(kit.primaryAction({ size: 'sm', disabled: () => busy(store) || !address.get().trim(), onClick: () => void submit() }, 'Add source'))}
          {slot(kit.quietButton({ size: 'sm', onClick: () => open.set(false) }, 'Cancel'))}
          <When source={() => busy(store)}>{() => kit.spinner()}</When>
        </div>
      </div>,
    )
  return reactView(
    <div className="contents">
      <When source={() => !open.get()}>
        {() => kit.settingsRow({ title: 'Add a source' }, kit.secondaryAction({ size: 'sm', onClick: () => open.set(true) }, 'Add'))}
      </When>
      <Watch source={() => open.get()}>{visible => (visible ? form() : null)}</Watch>
    </div>,
  )
}

const sourcesSection = (kit: Kit, store: FeatureStore, sources: AddonSource[]) =>
  kit.settingsSection({ ...settingMark(sourcesItem.id), title: 'Sources' }, ...sources.map(source => sourceRow(kit, store, source)), addForm(kit, store))

export { sourcesSection }
