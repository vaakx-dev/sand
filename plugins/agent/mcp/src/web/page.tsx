import { Watch, Rows } from '@sand/web-client/web/contract'
import type { Kit, Tone } from '@sand/ui-kit/contract'
import type { ServerState, ServerStatus } from '../contract'
import { sig, type Sig } from '@sand/reactive'

const looks: Record<ServerStatus['state'], { tone?: Tone; label: string }> = {
  off: { label: 'Off' },
  connecting: { label: 'Connecting' },
  ready: { label: 'Connected' },
  failed: { tone: 'danger', label: 'Failed' },
}

const serverDetail = ({ errorText, toneText }: Kit, { address, status }: ServerState) => {
  const { tone, label } = looks[status.state]
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div>
        <span className={tone && toneText[tone]}>{label}</span>
        {' · '}
        <span className="font-mono wrap-anywhere">{address}</span>
      </div>
      {status.state === 'failed' ? errorText(status.error) : null}
    </div>
  )
}

type Reconnect = (name: string) => void

const serverRow = (kit: Kit, server: Sig<ServerState>, reconnect: Reconnect) => {
  const open = sig(false)
  return <Watch source={server}>{value => {
    const { status, name } = value
    const row = { title: name, detail: serverDetail(kit, value) }
    if (status.state === 'failed') return kit.settingsRow(row, kit.secondaryAction({ size: 'sm', onClick: () => reconnect(name) }, 'Reconnect'))
    if (status.state !== 'ready') return kit.settingsRow(row)
    return kit.expandRow(
      {},
      kit.settingsRow({ ...row, expanded: open, onOpen: open.toggle() }),
      <Watch source={open}>{shown => shown && kit.rowDetail(status.tools.length ? status.tools.map(tool => (
        <code key={tool} className="text-xs wrap-anywhere text-neutral-300">{tool}</code>
      )) : kit.secondaryText('No tools'))}</Watch>,
    )
  }}</Watch>
}

const serverRows = (kit: Kit, servers: Sig<ServerState[] | undefined>, reconnect: Reconnect) => (
  <Watch source={servers.map(value => value?.length ?? 0)}>
    {count =>
      count
        ? kit.settingsSection(
            {},
            <Rows<ServerState> items={servers.map(value => value ?? [])} identify={server => server.name}>
              {server => serverRow(kit, server, reconnect)}
            </Rows>,
          )
        : kit.emptyState({ text: 'None. Add them under [plugins.mcp.servers.<name>] in sand.toml.' })
    }
  </Watch>
)

export const serversPage = (kit: Kit, servers: Sig<ServerState[] | undefined>, reconnect: Reconnect, onMount?: () => (() => void) | void) => (
  <div className="flex flex-col gap-6" ref={node => (node ? onMount?.() : undefined)}>
    <Watch source={servers.map(value => value === undefined)}>{loading => (loading ? kit.loadingState() : serverRows(kit, servers, reconnect))}</Watch>
  </div>
)
