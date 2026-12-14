import { slot, reactView, Rows, Watch } from '@sand/web-client/web/contract'
import type { Kit } from '@sand/ui-kit/contract'
import type { Row, Subject } from '@sand/ui-shell/contract'
import { derive, type Sig } from '@sand/reactive'
import type { DevServer, SharedSite } from '../contract'

interface Shown extends DevServer {
  device: string
}

type Target = Pick<Shown, 'port' | 'session' | 'device'>

interface Actions {
  open(server: Target): void
  stop(server: Target): void
}

interface Card extends Actions {
  servers(subject: Subject): Shown[]
}

interface Line {
  row: Row
  hint: string
}

const captionOf = (count: number) => `Dev servers · ${count} running`

const keyOf = (server: Shown) => `${server.device} ${server.port} ${server.pid}`

const serverLine = (kit: Kit, { open, stop }: Actions, target: Target, { row, hint }: Line) =>
  reactView(
    <div className="flex min-w-0 items-center gap-1">
      {slot(
        kit.workRow(
          { surface: 'raised', class: 'min-w-0 flex-1', title: `Open ${hint}`, onClick: () => open(target) },
          kit.rowBody(() => row),
        ),
      )}
      {slot(kit.iconButton({ size: 'sm', 'aria-label': `Open ${row.label}`, title: 'Open', onClick: () => open(target) }, kit.icon('external', 'sm')))}
      {slot(kit.iconButton({ size: 'sm', 'aria-label': `Stop ${row.label}`, title: 'Stop', onClick: () => stop(target) }, kit.icon('stop', 'sm')))}
    </div>,
  )

const detailsLine = (kit: Kit, server: Shown): Line => ({
  hint: server.url,
  row: { id: keyOf(server), label: `localhost:${server.port}`, detail: () => kit.monoMeta(server.command), lead: () => kit.icon('globe', 'sm') },
})

const serversCard = (kit: Kit, card: Card) => (subject: () => Subject) => {
  const listed = derive(() => card.servers(subject()))
  return reactView(
    <div className="flex min-w-0 flex-col">
      {slot(kit.cardCaption(() => captionOf(listed.get().length)))}
      <div className="flex min-w-0 flex-col">
        <Rows items={listed} identify={keyOf}>
          {(server: Sig<Shown>) => serverLine(kit, card, server.get(), detailsLine(kit, server.get()))}
        </Rows>
      </div>
    </div>,
  )
}

const sharedRow = (kit: Kit, { port, title }: SharedSite): Row => ({
  id: `shared ${port}`,
  label: title,
  detail: () => kit.monoMeta(`localhost:${port}`),
  lead: () => kit.icon('globe', 'sm'),
})

const sharedCard = (kit: Kit, actions: Actions, target: Target, site: SharedSite, running: () => boolean) => {
  const row = sharedRow(kit, site)
  const stopped = () => reactView(<div className="px-2 py-2">{slot(kit.rowBody(() => ({ ...row, status: 'stopped', quiet: true })))}</div>)
  return reactView(
    <div className="flex min-w-0 flex-col">
      <Watch source={running}>{live => (live ? serverLine(kit, actions, target, { row, hint: site.title }) : stopped())}</Watch>
    </div>,
  )
}

export { serversCard, sharedCard, type Shown, type Target }
