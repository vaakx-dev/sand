import { View } from '@tamagui/core'
import type { Kit } from '@sand/ui-kit/contract'
import { useSignal } from '@sand/reactive'
import { useLayoutEffect, type ReactElement } from 'react'
import { Control } from '../integrations/root'
import type { UsageModel } from '../model'
import { ForecastSection } from './forecast'
import { PlansSection } from './plans'
import { SpendSection } from './spend'
import { Refresh, Notices } from './toolbar'

export interface Props {
  kit: Kit
  model: UsageModel
}
function Body({ kit, model }: Props) {
  const usage = useSignal(model.usage)
  const busy = useSignal(model.busy)
  const notices = useSignal(model.notices)
  if (!usage) {
    if (busy) return <Control build={() => kit.loadingState()} />
    return notices.length ? null : <Control build={() => kit.emptyState({ text: 'No usage yet.' })} />
  }
  return (
    <div className="flex flex-col gap-10">
      <ForecastSection kit={kit} model={model} />
      <PlansSection kit={kit} model={model} />
      <SpendSection kit={kit} model={model} usage={usage} />
    </div>
  )
}
export function UsagePage({ kit, model, register }: Props & { register: (element: ReactElement) => () => void }) {
  useLayoutEffect(() => register(<Refresh kit={kit} model={model} />), [kit, model, register])
  return (
    <div className="min-h-0 flex-1 overflow-auto overscroll-contain" style={{ scrollbarGutter: 'stable both-edges' }}>
      <div className="ui-page-column mx-auto w-full px-4 pt-4 pb-8 sm:px-6 sm:pt-5 sm:pb-12">
        <View width="100%" flexDirection="column" gap="$6">
          <Notices model={model} />
          <Body kit={kit} model={model} />
        </View>
      </div>
    </div>
  )
}
