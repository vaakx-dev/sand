import type { Subject } from '@sand/ui-shell/contract'
import { threadRouteKind } from '@sand/web-client/contract'
import { Rows, When } from '@sand/web-client/web/contract'
import { derive, onInterval, sig, type Sig } from '@sand/reactive'
import { duration } from '@sand/util'
import type { Parts } from '../parts'
import type { ActivityDeps, ActiveAgentItem, RunningJob, RunningServer } from './snapshot'

const AGENT_LIMIT = 5

function stopButton(kit: Parts['ctx']['kit'], title: () => string, stop: () => void) {
  return kit.plainButton({
    class: 'ui-touch-target inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-danger-500/30 px-2 text-xs font-medium text-danger-400 transition-colors hover:bg-danger-500/10 touch:h-8',
    'aria-label': () => `Stop ${title()}`,
    onClick: event => {
      event.stopPropagation()
      stop()
    },
  }, kit.icon('stop', 'xs', true), 'Stop')
}

function serverRow(deps: ActivityDeps, item: Sig<RunningServer>) {
  const { kit } = deps.parts.ctx
  const open = () => deps.servers()?.open(item.get().server)
  const stop = () => deps.servers()?.stop(item.get().server)
  return kit.listRow({
    lead: kit.icon('globe', 'sm'),
    title: () => item.get().title,
    meta: () => `Owner: ${item.get().ownerName}${item.get().detail ? ` · ${item.get().detail}` : ''}`,
    'aria-label': () => `Open ${item.get().title}`,
    onClick: open,
    trail: kit.icon('external', 'sm'),
    actions: stopButton(kit, () => item.get().title, stop),
  })
}

function jobRow(deps: ActivityDeps, item: Sig<RunningJob>, now: Sig<number>) {
  const { kit } = deps.parts.ctx
  const stop = () => void deps.parts.toasts.attempt(`Couldn’t stop ${item.get().title}`, () => deps.jobs()?.cancel(item.get().job.id) ?? Promise.resolve())
  const open = sig(false)
  return kit.expandRow(
    {},
    kit.listRow({
      lead: kit.icon('term', 'sm'),
      title: () => item.get().title,
      meta: () => `Owner: ${item.get().ownerName} · ${duration(now.get() - item.get().job.started)}`,
      expanded: open,
      onClick: open.toggle(),
      actions: stopButton(kit, () => item.get().title, stop),
    }),
    <When source={open}>{() => kit.rowDetail(deps.jobs()?.detail(item.get().job))}</When>,
  )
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

function activeAgentRow(parts: Parts, item: Sig<ActiveAgentItem>, now: Sig<number>) {
  const { kit, shell } = parts.ctx
  const stop = () => void parts.toasts.attempt(`Couldn’t stop ${item.get().name}`, () => parts.store.stop(item.get().id))
  return kit.listRow({
    lead: kit.icon('sparkles', 'sm'),
    title: () => item.get().name,
    meta: () => {
      const { statusText, busySince } = item.get()
      return busySince === undefined ? statusText : `${statusText} · ${duration(now.get() - busySince)}`
    },
    'aria-label': () => `Open ${item.get().name}`,
    opens: true,
    onClick: () => shell.open({ kind: threadRouteKind, id: item.get().id }),
    actions: stopButton(kit, () => item.get().name, stop),
  })
}

function activeAgentsView(deps: ActivityDeps, subject: () => Subject) {
  const { kit } = deps.parts.ctx
  const agents = derive(() => deps.read(subject()).activeAgents)
  const expanded = sig(false)
  const visible = derive(() => expanded.get() ? agents.get() : agents.get().slice(0, AGENT_LIMIT))
  const now = sig(Date.now())
  return (
    <div className="flex min-w-0 flex-col" ref={node => (node ? onInterval(() => now.set(Date.now()), 5_000) : undefined)}>
      {kit.cardCaption(() => `Active agents · ${agents.get().length}`)}
      <div className="ui-divider-list flex min-w-0 flex-col">
        <Rows items={visible} identify={agent => agent.id}>
          {agent => activeAgentRow(deps.parts, agent, now)}
        </Rows>
      </div>
      <When source={() => agents.get().length > AGENT_LIMIT}>
        {() => kit.quietButton({ size: 'sm', 'aria-expanded': expanded, onClick: expanded.toggle() },
          () => expanded.get() ? 'Show fewer' : `Show all ${agents.get().length} agents`,
        )}
      </When>
    </div>
  )
}

export { activeAgentsView, runningActivityView }
