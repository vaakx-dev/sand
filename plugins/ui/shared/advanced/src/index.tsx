import { sig, useSignal } from '@sand/reactive'
import { settingMark, settings } from '@sand/settings/contract'
import { Section, SettingsRow, Switch } from '@sand/ui'
import { definePlugin } from 'drydock'
import { advanced } from './contract'
import { readStored, writeStored } from './integrations/stored'

const item = { id: 'advanced', label: 'Advanced controls', keywords: ['bot computer', 'monthly limit', 'expert'] }

function AdvancedRow({ on, set }: { on: ReturnType<typeof sig<boolean>>; set: (value: boolean) => void }) {
  const checked = useSignal(on)
  return (
    <Section>
      <div {...settingMark(item.id)}>
        <SettingsRow
          label={item.label}
          control={<Switch checked={checked} label={item.label} onCheckedChange={next => set(next)} />}
        />
      </div>
    </Section>
  )
}

export default definePlugin({
  name: 'advanced',
  description: 'The Advanced controls switch in Settings, which other plugins read to show advanced controls',
  apply(ctx) {
    const on = sig(readStored())
    const set = (value: boolean) => {
      on.set(value)
      writeStored(value)
    }
    ctx.provide(advanced, { on: () => on.get(), set })
    ctx.watch(settings, found =>
      found?.section({
        page: 'features-core',
        id: 'advanced',
        order: 10,
        items: [item],
        body: () => () => <AdvancedRow on={on} set={set} />,
      }),
    )
  },
})
