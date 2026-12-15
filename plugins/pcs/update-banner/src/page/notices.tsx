import { Fragment } from 'react'
import { When, Watch } from '@sand/web-client/web/contract'
import type { HomeNotice } from '@sand/host-updates/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { derive, sig } from '@sand/reactive'
import type { Fleet } from '../fleet/model'

interface PcNotice {
  key: string
  pc: string
  notice: HomeNotice
}

const noticesOf = (fleet: Fleet): PcNotice[] => {
  const pcs = fleet.pcs.get().filter(pc => pc.online)
  const named = pcs.filter(pc => pc.state?.notices?.length).length > 1
  return pcs.flatMap(pc => (pc.state?.notices ?? []).map(notice => ({ key: pc.key, pc: named ? `${pc.name}: ` : '', notice })))
}

const details = (kit: Kit, text: string) => {
  const open = sig(false)
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-1 text-xs text-neutral-500">
        <Watch source={open}>
          {expanded => (
            <button
              type="button"
              className="cursor-pointer rounded-sm underline hover:text-neutral-100"
              aria-expanded={expanded}
              onClick={() => open.set(!expanded)}
            >
              Details
            </button>
          )}
        </Watch>
        <When source={open}>{() => kit.copyButton({ text: () => text, surface: 'raised' })}</When>
      </div>
      <When source={open}>{() => <pre className="font-mono text-xs whitespace-pre-wrap wrap-anywhere text-neutral-500">{text}</pre>}</When>
    </div>
  )
}

const noticeCard = (kit: Kit, fleet: Fleet, { key, pc, notice }: PcNotice) =>
  kit.banner(
    { tone: 'warning', title: `${pc}${notice.title}`, detail: notice.summary, dismiss: () => void fleet.dismiss(key, notice.id) },
    details(kit, notice.details),
  )

export const noticesSection = (kit: Kit, fleet: Fleet) => {
  const notices = derive(() => noticesOf(fleet))
  return (
    <Watch source={notices.map(list => list.map(({ key, notice }) => `${key}/${notice.id}/${notice.details}`).join())}>
      {() => {
        const list = notices.get()
        return list.length ? (
          <div className="flex flex-col gap-2">
            {list.map(found => (
              <Fragment key={`${found.key}/${found.notice.id}`}>{noticeCard(kit, fleet, found)}</Fragment>
            ))}
          </div>
        ) : null
      }}
    </Watch>
  )
}
