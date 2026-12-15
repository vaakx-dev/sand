import { createRef } from 'react'
import { Watch } from '@sand/web-client/web/contract'
import type { ReactNode as Child } from 'react'
import { completionView } from '../complete/view'
import { failureBanner } from '../errors/banners'
import { bannerRow } from './banner'
import type { Field, FieldParts } from './field'
import { tab } from './tab'

const completionPopup = (hidden: () => boolean, ...children: Child[]) => (
  <Watch source={hidden}>
    {hiddenNow => (
      <div className="ui-panel absolute inset-x-0 bottom-full z-20 mb-2 max-h-80 overflow-auto bg-neutral-950 p-1.5 shadow-xl animate-fade" hidden={hiddenNow}>
        {children}
      </div>
    )}
  </Watch>
)

export const dock = ({ ctx, model, slots }: FieldParts, field: Field, ...banners: Child[]) => {
  const completing = () => field.completion.visible.get()
  const completions = completionPopup(() => !completing(), ...completionView(ctx.kit, field.completion))
  const root = createRef<HTMLDivElement>()
  const view = (
    <div ref={root} className="shrink-0 pt-2 pb-3">
      <div className={['relative px-4', ctx.kit.pageColumn].filter(Boolean).join(' ')}>
        {slots.host('above', 'pointer-events-auto mb-2 flex items-center gap-1.5', field.here)}
        <Watch source={completing}>
          {hiddenNow => (
            <div className="pointer-events-auto flex flex-col" hidden={hiddenNow}>
              {slots.host('banner', 'contents', field.here, bannerRow)}
              {failureBanner(ctx, model)}
              {banners}
            </div>
          )}
        </Watch>
        <div className="pointer-events-auto">{tab(ctx.kit, slots, completing, field.here)}</div>
        <div className="pointer-events-auto relative" ref={node => (node ? ctx.kit.onPressOutside(node, field.completion.close) : undefined)}>
          {completions}
          {field.node}
        </div>
      </div>
      <Watch source={model.shelf}>{shelf => shelf?.drops(() => root.current?.parentElement ?? null) ?? null}</Watch>
    </div>
  )
  return view
}
