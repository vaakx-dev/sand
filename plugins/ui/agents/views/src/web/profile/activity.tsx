import type { Subject } from '@sand/ui-shell/contract'
import { threadRouteKind } from '@sand/web-client/contract'
import { Rows, Watch } from '@sand/web-client/web/contract'
import { derive, onInterval, sig, type Sig } from '@sand/reactive'
import type { ReactNode as Child } from 'react'
import type { Parts } from '../parts'
import type { ActivityDeps, ActiveAgentItem, RunningJob, RunningServer } from './snapshot'

function formatElapsed(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`
  const hours = Math.floor(minutes / 60)
  return `${hours}h ${minutes % 60}m`
}

interface ActivityRowOptions {
  lead: Child
  title: () => string
  meta: () => string
  trailing: Child
  metaTone?: 'text' | 'metric'
}

function activityRow({ lead, title, meta, trailing, metaTone = 'text' }: ActivityRowOptions) {
  const metaClass = metaTone === 'metric' ? 'ui-metric truncate text-xs text-neutral-400' : 'truncate text-xs text-neutral-400'
  return (
    <div className="flex min-w-0 items-center gap-2 px-2 py-1.5">
      {lead}
      <div className="flex min-w-0 flex-1 flex-col gap-px">
        <span className="truncate text-sm font-medium text-neutral-100"><Watch source={title}>{value => value}</Watch></span>
        <span className={metaClass}><Watch source={meta}>{value => value}</Watch></span>
      </div>
      {trailing}
    </div>
  )
}

function serverRow(deps: ActivityDeps, item: Sig<RunningServer>) {
  const { kit } = deps.parts.ctx
  const open = () => deps.servers()?.open(item.get().server)
  const stop = () => deps.servers()?.stop(item.get().server)
  return activityRow({
    lead: <span className="inline-flex shrink-0 text-neutral-400">{kit.icon('globe', 'sm')}</span>,
    title: () => item.get().title,
    meta: () => `Owner: ${item.get().ownerName}${item.get().detail ? ` · ${item.get().detail}` : ''}`,
    trailing: (
      <div className="flex shrink-0 items-center gap-1">
        {kit.iconButton({ size: 'sm', title: 'Open', 'aria-label': () => `Open ${item.get().title}`, onClick: open }, kit.icon('external', 'sm'))}
        {kit.iconButton({ size: 'sm', title: 'Stop', 'aria-label': () => `Stop ${item.get().title}`, onClick: stop }, kit.icon('stop', 'sm'))}
      </div>
    ),
  })
}

function jobRow(deps: ActivityDeps, item: Sig<RunningJob>, now: Sig<number>) {
  const { kit } = deps.parts.ctx
  const stop = () => void deps.parts.toasts.attempt(`Couldn’t stop ${item.get().title}`, () => deps.jobs()?.cancel(item.get().job.id) ?? Promise.resolve())
  return activityRow({
    lead: <span className="inline-flex shrink-0 text-neutral-400">{kit.icon('term', 'sm')}</span>,
    title: () => item.get().title,
    meta: () => `Owner: ${item.get().ownerName} · ${formatElapsed(now.get() - item.get().job.started)}`,
    metaTone: 'metric',
    trailing: kit.iconButton({ size: 'sm', title: 'Stop', 'aria-label': () => `Stop ${item.get().title}`, onClick: stop }, kit.icon('stop', 'sm')),
  })
}

function runningActivityView(deps: ActivityDeps, subject: () => Subject) {
  const { kit } = deps.parts.ctx
  const now = sig(Date.now())
  const snapshot = derive(() => deps.read(subject()))
  const servers = derive(() => snapshot.get().servers)
  const jobs = derive(() => snapshot.get().jobs)

  return (
    <div className="flex min-w-0 flex-col" ref={node => (node ? onInterval(() => now.set(Date.now()), 5_000) : undefined)}>
      {kit.cardCaption('Running servers & jobs')}
      <div className="ui-divider-list flex min-w-0 flex-col">
        <div className="contents">
          <Rows items={servers} identify={entry => `${entry.server.device}:${entry.server.port}:${entry.server.pid}`}>
            {entry => serverRow(deps, entry)}
          </Rows>
        </div>
        <div className="contents">
          <Rows items={jobs} identify={entry => entry.job.id}>
            {entry => jobRow(deps, entry, now)}
          </Rows>
        </div>
      </div>
    </div>
  )
}

function activeAgentRow(parts: Parts, item: Sig<ActiveAgentItem>) {
  const { kit, shell } = parts.ctx
  const open = () => shell.open({ kind: threadRouteKind, id: item.get().id })
  return activityRow({
    lead: <span className="inline-flex shrink-0 text-neutral-400">{kit.icon('sparkles', 'sm')}</span>,
    title: () => item.get().name,
    meta: () => item.get().statusText,
    trailing: kit.secondaryAction({ size: 'sm', 'aria-label': () => `Open ${item.get().name}`, onClick: open }, 'Open'),
  })
}

function activeAgentsView(deps: ActivityDeps, subject: () => Subject) {
  const agents = derive(() => deps.read(subject()).activeAgents)
  return (
    <div className="flex min-w-0 flex-col">
      {deps.parts.ctx.kit.cardCaption('Active agents')}
      <div className="ui-divider-list flex min-w-0 flex-col">
        <Rows items={agents} identify={agent => agent.id}>
          {agent => activeAgentRow(deps.parts, agent)}
        </Rows>
      </div>
    </div>
  )
}

export { activeAgentsView, runningActivityView }
