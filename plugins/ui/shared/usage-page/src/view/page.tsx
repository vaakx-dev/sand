import { useEffect } from 'react'
import type { Kit } from '@sand/ui-kit/contract'
import type { UsageModel } from '../model'
import { ForecastSection } from './forecast'
import { PlansSection } from './plans'
import { SpendSection } from './spend'
import { Notices } from './toolbar'
export { Refresh } from './toolbar'

export interface Props {
  kit: Kit
  model: UsageModel
}

export function UsagePage({ kit, model }: Props) {
  useEffect(() => model.open(), [model])
  return (
    <div className="min-h-0 flex-1 overflow-auto overscroll-contain" style={{ scrollbarGutter: 'stable both-edges' }}>
      <div className="ui-page-column mx-auto w-full px-4 pt-4 pb-8 sm:px-6 sm:pt-5 sm:pb-12">
        <div className="flex w-full flex-col gap-6">
          <Notices kit={kit} model={model} />
          <div className="flex flex-col gap-8 sm:gap-10">
            <ForecastSection kit={kit} model={model} />
            <PlansSection kit={kit} model={model} />
            <SpendSection kit={kit} model={model} />
          </div>
        </div>
      </div>
    </div>
  )
}
