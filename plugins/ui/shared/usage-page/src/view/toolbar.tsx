import { exactTime } from '@sand/util'
import { effect, useSignal } from '@sand/reactive'
import { useEffect, useState } from 'react'
import { Control } from '../integrations/root'
import { lastChecked } from '../data/pool'
import { agoText } from '../format'
import { Meta } from './section'
import { noticeText } from './notices'
import type { Props } from './page'

export function Refresh({ kit, model }: Props) {
  useSignal(model.now)
  const at = lastChecked(useSignal(model.plans))
  const failed = useSignal(model.refreshFailed)
  const label = 'Check limits and reload usage'
  const text = at ? 'Checked ' + agoText(at) + (failed ? ' · refresh failed' : '') : failed ? 'Refresh failed' : ''
  const [waiting, setWaiting] = useState(false)
  useEffect(
    () =>
      effect(() => {
        const delayed = kit.delayed(() => model.busy.get() || model.checking.get())
        effect(() => setWaiting(delayed.get()))
      }),
    [kit, model],
  )
  return (
    <div className="flex shrink-0 items-center gap-2">
      <span className="ui-section-meta ui-metric hidden shrink-0 text-neutral-500 sm:inline" title={at ? exactTime(at) : ''}>
        <Meta>{text}</Meta>
      </span>
      <Control
        build={() =>
          kit.iconButton(
            { 'aria-label': label, title: label, disabled: () => model.busy.get() || model.checking.get(), onClick: model.reload },
            waiting ? kit.spinner('md') : kit.icon('reload', 'md'),
          )
        }
      />
    </div>
  )
}
export function Notices({ model }: Pick<Props, 'model'>) {
  useSignal(model.now)
  const notices = useSignal(model.notices)
  return notices.length ? (
    <div className="flex min-w-0 flex-col gap-1 px-1">
      {notices.map(notice => (
        <span key={notice.pc.id} title={notice.failure}>
          <Meta>{noticeText(notice)}</Meta>
        </span>
      ))}
    </div>
  ) : null
}
