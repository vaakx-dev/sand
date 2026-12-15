import { settings, type Settings } from '@sand/settings/contract'
import { shell, type Aside, type Route, type Screen } from '@sand/ui-shell/contract'
import { useComputed } from '@sand/reactive'
import { definePlugin } from 'drydock'

const unbroken = 'x'.repeat(300)

const titles: Record<string, string> = { plain: 'Plain screen', split: 'Split screen', chat: 'Chat screen' }

const lines = Array.from({ length: 40 }, (_, line) => <p key={line} className="py-2">Line {line} of a long screen.</p>)

const body = (id: string) => (
  <div className="flex min-h-0 flex-1 flex-col">
    <div className="min-h-0 flex-1 overflow-y-auto px-4">
      <p>Fixture {id}</p>
      <div className="overflow-x-auto">
        <table><tbody><tr><td>Wide</td><td>{unbroken}</td><td>table cell content</td></tr></tbody></table>
      </div>
      {lines}
    </div>
    <div className="shrink-0 p-2">
      <textarea className="w-full rounded-md bg-neutral-800 p-2" aria-label="Message" placeholder="Message" />
    </div>
  </div>
)

function Title({ route, id }: { route: () => Route; id: string }) {
  return <h2 className="ml-2 truncate text-sm font-medium">{titles[id] ?? id}<span className="ml-2 text-neutral-500">{useComputed(() => route().tab ?? '')}</span></h2>
}

function Details({ route }: { route: () => Route }) {
  const shown = useComputed(route)
  return <div className="p-2"><div>Details of {shown.kind}/{shown.id ?? ''}</div><div className="mt-2">Details content</div></div>
}

const screen = (route: () => Route): Screen => {
  const id = route().id ?? 'plain'
  return {
    head: () => <Title route={route} id={id} />,
    main: () => body(id),
    split: id === 'split',
  }
}

const aside: Aside = {
  id: 'fixture-aside',
  kind: 'card',
  label: 'Fixture details',
  icon: 'eye',
  shows: route => route.kind === 'fixture',
  render: route => <Details route={route} />,
}

const panel: Aside = {
  id: 'fixture-panel',
  kind: 'panel',
  label: 'Fixture panel',
  icon: 'panel',
  order: 1,
  shows: route => route.kind === 'fixture' && route.id !== 'chat',
  render: () => <div className="p-2">Panel content</div>,
}

const drawer: Aside = {
  id: 'fixture-drawer',
  kind: 'drawer',
  label: 'Fixture terminal',
  icon: 'term',
  shows: route => route.kind === 'fixture',
  render: () => <div className="p-2">Terminal content</div>,
}

const settingsPages = (found: Settings) => {
  const stops = [
    found.page({ id: 'fixture-parent', label: 'Fixture parent', body: () => () => <p>Parent page</p> }),
    found.page({ id: 'fixture-child', label: 'Fixture child', parent: 'fixture-parent', body: () => () => <p>Child page</p> }),
  ]
  return () => {
    for (const stop of stops) void stop()
  }
}

export default definePlugin({
  name: 'shell-fixture',
  description: 'Routes, rows and a sheet for testing the shell',
  inject: { shell },
  apply(ctx) {
    const frame = ctx.shell
    const sheet = () =>
      frame.sheet({
        label: 'Fixture sheet',
        head: () => <h2 className="text-sm font-medium">Fixture sheet</h2>,
        body: () => <p>Sheet body</p>,
      })
    ctx.effect(() => frame.nav({ id: 'fixture-sheet', label: 'Open sheet', icon: 'eye', order: 50, run: sheet }))
    ctx.effect(() =>
      frame.section({
        id: 'fixture',
        groups: () => [
          {
            id: 'screens',
            label: 'Fixtures',
            rows: [
              { id: 'plain', label: 'Plain screen', status: 'running', at: Date.now() - 4 * 60_000, to: { kind: 'fixture', id: 'plain' } },
              { id: 'split', label: 'Split screen', status: 'waiting', to: { kind: 'fixture', id: 'split' } },
              { id: 'chat', label: 'Chat screen', to: { kind: 'fixture', id: 'chat' } },
            ],
          },
        ],
      }),
    )
    ctx.effect(() => frame.route({ kind: 'fixture', render: screen }))
    ctx.effect(() => frame.route({ kind: 'fixture-start', lands: true, render: () => ({ head: () => 'Start', main: () => <p>Start screen</p> }) }))
    ctx.effect(() => frame.subject(route => (route.kind === 'fixture' && route.id === 'chat' ? { session: 'fixture-chat', device: 'fixture' } : undefined)))
    ctx.effect(() => frame.aside(aside))
    ctx.effect(() => frame.aside(panel))
    ctx.effect(() => frame.aside(drawer))
    ctx.watch(settings, found => found && settingsPages(found))
  },
})
