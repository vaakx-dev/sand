import { DeviceRow, reactView } from '@sand/device-screen/web'
import { collectScope, disposeAll, useSignal, useComputed } from '@sand/reactive'
import type { SheetSpec } from '@sand/ui-shell/contract'
import { useEffect, useState } from 'react'
import { pcSettings, type PcSettings } from '../data/pc-settings'
import { platformWords } from '../requests/words'
import { Remove } from '../shared/parts'
import { dateWords } from '../shared/time'
import { Dot } from '../status/dot'
import { statusWords, toneOf } from '../status/words'
import type { Ui } from '../ui'
import { NameField } from './name'
import { Routes } from './routes/section'
import { Switches } from './switches'

export const detailsSheet = (ui: Ui, pc: string, close: () => void): SheetSpec => {
  const name = () => ui.data.nameOf(pc)
  const home = pc === ui.data.homeId()
  function Details() {
    const [settings, setSettings] = useState<PcSettings>()
    useSignal(ui.data.changes.version)
    const view = ui.ctx.pcs.get(pc)
    const record = useComputed(() => ui.data.devices.get(pc))
    const online = !!view?.online
    const now = useSignal(ui.data.now)
    useEffect(() => {
      const { value, scope } = collectScope(() => (home ? ui.data.home : pcSettings(ui.ctx, pc)))
      setSettings(value)
      return () => disposeAll(scope)
    }, [])
    useEffect(() => {
      if (online && settings) void settings.refresh()
    }, [settings, online])
    const text = view ? statusWords(view, ui.data.nameOf, ui.device(), now) : 'Not one of your PCs any more'
    const words = online ? `Connected · ${text}` : text
    const detail = [platformWords(view?.platform ?? record?.platform), record && `added ${dateWords(record.added)} by ${ui.data.nameOf(record.addedBy)}`]
      .filter(Boolean)
      .join(' · ')
    return (
      <>
        <NameField {...{ ui, pc }} />
        <DeviceRow lead={<Dot tone={view ? toneOf(view.status) : 'off'} label={words} />} title={words} detail={detail} />
        <Routes {...{ ui, pc }} />
        {settings && <Switches {...{ ui, settings, online }} />}
        {!home && (
          <DeviceRow title="Remove PC" detail={`${name()} and your other devices stop trusting each other. To use it again, add it again.`}>
            <Remove ui={ui} id={pc} close={close} />
          </DeviceRow>
        )}
      </>
    )
  }
  return { label: name, title: name, body: () => reactView(<Details />), onClose: close }
}
