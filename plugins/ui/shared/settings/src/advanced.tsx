import { useSignal, type Sig } from '@sand/reactive'
import { Section, SettingsRow, Switch } from '@sand/ui'
import { settingMark, type SettingsItem } from './contract'

export function AdvancedRow({ item, on, set }: { item: SettingsItem; on: Sig<boolean>; set(value: boolean): void }) {
  const checked = useSignal(on)
  return (
    <Section>
      <div {...settingMark(item.id)}>
        <SettingsRow label={item.label} control={<Switch checked={checked} label={item.label} onCheckedChange={set} />} />
      </div>
    </Section>
  )
}
