import { DeviceSection } from '@sand/device-screen/web'
import { pcIcons, type PcView } from '@sand/devices-contract'
import { useSignal, useComputed, effect } from '@sand/reactive'
import { settingMark } from '@sand/settings/contract'
import { Button, Icon } from '@sand/ui'
import { ChevronRight } from 'lucide'
import { useState, useEffect } from 'react'
import { iconKinds } from '../../icon/kinds'
import { ErrorLine, Mark } from '../../shared/parts'
import { StatusLine } from '../../status/dot'
import { statusWords, toneOf } from '../../status/words'
import type { Ui } from '../../ui'
import { InstallRow, WaitingRow } from './install-row'

function PcRow({ ui, view }: { ui: Ui; view: PcView }) {
  const [picking, setPicking] = useState(false)
  const name = useComputed(() => ui.data.nameOf(view.id))
  const words = useComputed(() => statusWords(view, ui.data.nameOf, ui.device(), ui.data.now.get()))
  return (
    <div className="flex flex-col">
      <div className="ui-settings-row flex items-center">
        <button type="button" title="Change icon" aria-label={`Change ${name}’s icon`} aria-expanded={picking} onClick={() => setPicking(!picking)}>
          <Mark name={iconKinds[view.icon].glyph} />
        </button>
        <button
          type="button"
          className="ui-row -mx-2 -my-1.5 flex min-w-0 flex-1 items-center gap-3 px-2 py-1.5 text-left transition-colors hover:bg-neutral-800"
          onFocus={ui.open.prefetch.details}
          onPointerEnter={ui.open.prefetch.details}
          onClick={() => ui.open.details(view.id)}
        >
          <span className="ui-settings-label flex flex-1 flex-col">
            <span className="ui-settings-title">{name}</span>
            <span className="ui-settings-desc">
              <StatusLine tone={toneOf(view.status)} label={words} />
            </span>
          </span>
          <Icon node={ChevronRight} size={14} />
        </button>
        {view.status.phase !== 'connected' && (
          <Button
            size="sm"
            variant={view.status.phase === 'blocked' ? 'default' : 'ghost'}
            onFocus={ui.open.prefetch.why}
            onPointerEnter={ui.open.prefetch.why}
            onClick={() => ui.open.why(view.id)}
          >
            Why?
          </Button>
        )}
      </div>
      {picking && (
        <div className="pb-3 pl-12">
          <div className="grid max-w-80 grid-cols-4 gap-1.5" role="group" aria-label="Icon">
            {pcIcons.map(kind => (
              <button
                type="button"
                key={kind}
                aria-pressed={kind === view.icon}
                className="flex min-w-0 flex-col items-center gap-1.5 rounded-lg px-1 py-2 text-xs hover:bg-neutral-800 aria-pressed:bg-accent-500/15"
                onClick={() => {
                  setPicking(false)
                  if (kind !== view.icon) void ui.toasts.attempt(`Couldn’t change ${name}’s icon`, () => ui.data.devices.setIcon(view.id, kind))
                }}
              >
                <Mark name={iconKinds[kind].glyph} />
                {iconKinds[kind].label}
                {view.detectedIcon === kind && <small>detected</small>}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

export function PCs({ ui, add }: { ui: Ui; add: React.ReactNode }) {
  const { data } = ui
  const pcs = useSignal(data.pcs).toSorted((a, b) => Number(b.home) - Number(a.home) || a.name.localeCompare(b.name))
  const several = useComputed(ui.several)
  const error = useSignal(data.installs.progress.error)
  const installs = () => ({ running: data.installs.running(data.now.get()), waiting: data.installs.waiting(data.now.get()) })
  const [visible, setVisible] = useState(installs)
  useEffect(() => effect(() => setVisible(installs())), [data])
  return (
    <DeviceSection title="PCs" {...settingMark('pcs')} action={several && add}>
      {pcs.map(view => (
        <PcRow key={view.id} {...{ ui, view }} />
      ))}
      {visible.running.map(entry => (
        <InstallRow key={entry.install} {...{ ui, entry }} />
      ))}
      {visible.waiting.map(grant => (
        <WaitingRow key={grant.id} {...{ ui, grant }} />
      ))}
      {error && <ErrorLine text={`Couldn’t load installs: ${error}`} retry={data.installs.progress.refresh} />}
    </DeviceSection>
  )
}
