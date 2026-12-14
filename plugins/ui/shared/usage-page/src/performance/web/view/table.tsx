import { Control } from '../../../integrations/root'
import { Fragment } from 'react'
import type { Kit } from '@sand/ui-kit/contract'

import type { ChatPlace, ChatRow, PcReport, TreeUse, Use } from '../../contract'
import { amount, share } from '../format'

interface Row extends Use {
  key: string
  title: string
  where?: string
  hot?: boolean
  parts: TreeUse[]
}

const kindDots: Record<TreeUse['kind'], string> = { command: 'bg-neutral-100', app: 'bg-neutral-100/50', sand: 'bg-neutral-600', browser: 'bg-neutral-700' }

const kindNames: Record<TreeUse['kind'], string> = { command: 'command', app: 'app', sand: 'sand', browser: 'shared' }

const figures = (use: Use, hot = false) => (
  <>
    <span className={['ui-metric w-20 shrink-0 text-right', hot ? 'font-semibold text-neutral-100' : 'text-neutral-200'].filter(Boolean).join(' ')}>
      {amount(use.bytes)}
    </span>
    <span className="ui-metric w-16 shrink-0 text-right text-neutral-400">{share(use.cpu)}</span>
  </>
)

const head = () => (
  <div className="flex items-center gap-3 px-3 py-1.5 text-xs font-medium text-neutral-400">
    <span className="min-w-0 flex-1">{'Using the most'}</span>
    <span className="w-20 shrink-0 text-right">{'Memory'}</span>
    <span className="w-16 shrink-0 text-right">{'CPU'}</span>
  </div>
)

const name = (title: string, where: string | undefined, strong: boolean) => (
  <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 font-sans">
    <span className={['truncate text-sm', strong ? 'font-medium text-neutral-100' : 'text-neutral-400'].filter(Boolean).join(' ')}>{title}</span>
    {where ? <span className="truncate text-xs text-neutral-500">{where}</span> : null}
  </span>
)

const partRow = (part: TreeUse, index: number) => (
  <div key={index} className="ui-row flex items-center gap-3 py-1.5 pr-3 pl-10 text-xs text-neutral-400">
    <span className={['ui-status-dot shrink-0', kindDots[part.kind]].filter(Boolean).join(' ')} />
    <span className="flex min-w-0 flex-1 items-baseline gap-2 font-sans">
      <span className="truncate text-sm text-neutral-200">{part.label}</span>
      <span className="text-xs text-neutral-500">{kindNames[part.kind]}</span>
    </span>
    {figures(part)}
  </div>
)

const chatRows = (chats: ChatRow[], where: Where): Row[] =>
  chats.map((chat, index) => ({
    key: chat.conversation,
    title: chat.title,
    where: where(chat.place),
    hot: index === 0,
    bytes: chat.bytes,
    cpu: chat.cpu,
    parts: chat.trees,
  }))

export type Where = (place: ChatPlace) => string

export const usageTable = (kit: Kit, report: PcReport, { open, where, toggle }: { open: ReadonlySet<string>; where: Where; toggle: (key: string) => void }) => {
  const row = (entry: Row, strong: boolean) => {
    const expanded = open.has(entry.key)
    const line = (
      <>
        <span className="flex w-3 shrink-0 text-neutral-500">{!!entry.parts.length && <Control build={() => kit.chevron(() => expanded, 12)} />}</span>
        {name(entry.title, entry.where, strong)}
        {figures(entry, entry.hot)}
      </>
    )
    const look = 'ui-row flex w-full items-center gap-3 px-3 py-2 text-left text-xs text-neutral-100'
    return (
      <Fragment key={entry.key}>
        {entry.parts.length ? (
          <button
            type="button"
            className={look + ' cursor-pointer transition-colors hover:bg-neutral-800'}
            aria-expanded={expanded}
            onClick={() => toggle(entry.key)}
          >
            {line}
          </button>
        ) : (
          <div className={look}>{line}</div>
        )}
        {expanded && <div className="flex flex-col">{entry.parts.map(partRow)}</div>}
      </Fragment>
    )
  }
  return (
    <div className="ui-panel flex flex-col bg-neutral-950 p-2">
      {head()}
      {chatRows(report.chats, where).map(entry => row(entry, true))}
      {row({ key: 'sand', title: 'sand', ...report.sand }, false)}
      {row({ key: 'other', title: 'Other apps', ...report.other, parts: [] }, false)}
    </div>
  )
}
