import { exactTime } from '@sand/util'
import { effect, useSignal } from '@sand/reactive'
import { useEffect, useState } from 'react'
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
  const [waiting, setWaiting] = useState(false)
  useEffect(
    () =>
      effect(() => {
        const delayed = kit.delayed(() => model.busy.get() || model.historyBusy.get() || model.checking.get())
        effect(() => setWaiting(delayed.get()))
      }),
    [kit, model],
  )
  const status = at ? (
    <>
      <span className="hidden sm:inline">Checked </span>
      {agoText(at)}
      {failed ? (
        <>
          <span className="hidden sm:inline"> · refresh failed</span>
          <span className="sm:hidden"> · failed</span>
        </>
      ) : null}
    </>
  ) : failed ? (
    'Refresh failed'
  ) : null

  return (
    <div className="flex min-w-0 shrink-0 items-center gap-1.5 sm:gap-2">
      {status && (
        <span className="ui-section-meta ui-metric max-w-32 truncate text-neutral-500 sm:max-w-none" title={at ? exactTime(at) : ''}>
          <Meta>{status}</Meta>
        </span>
      )}
      {kit.iconButton(
        { 'aria-label': label, title: label, disabled: () => model.busy.get() || model.historyBusy.get() || model.checking.get(), onClick: model.reload },
        waiting ? kit.spinner('md') : kit.icon('reload', 'md'),
      )}
    </div>
  )
}

export function Notices({ kit, model }: Props) {
  useSignal(model.now)
  const notices = useSignal(model.notices)
  return notices.length ? (
    <div className="flex min-w-0 flex-col gap-1.5 px-1">
      {notices.map(notice => (
        <div key={notice.pc.id} className="flex min-w-0 items-center justify-between gap-2" title={notice.failure}>
          <Meta>{noticeText(notice)}</Meta>
          {notice.pc.online && notice.failure
            ? kit.quietButton({ size: 'sm', onClick: () => model.retryPc(notice.pc.id) }, 'Retry')
            : null}
        </div>
      ))}
    </div>
  ) : null
}
