import { slot, reactView, Watch, Rows } from '@sand/web-client/web/contract'
import type { Kit, Tone } from '@sand/ui-kit/contract'
import type { ServerState, ServerStatus } from '../contract'
import type { Sig } from '@sand/reactive'

const looks: Record<ServerStatus['state'], { tone?: Tone; label: string }> = {
  off: { label: 'Off' },
  connecting: { label: 'Connecting' },
  ready: { label: 'Connected' },
  failed: { tone: 'danger', label: 'Failed' },
}

const serverDetail = ({ errorText, toneText }: Kit, { address, status }: ServerState) => {
  const { tone, label } = looks[status.state]
  return reactView(
    <div className="flex min-w-0 flex-col gap-1">
      <div>
        <span className={tone && toneText[tone]}>{label}</span>
        {' · '}
        <span className="font-mono wrap-anywhere">{address}</span>
      </div>
      {slot(status.state === 'failed' ? errorText(status.error) : null)}
    </div>,
  )
}

const serverRow = (kit: Kit, server: Sig<ServerState>) =>
  kit.settingsRow({ title: server.map(value => value.name), detail: reactView(<Watch source={server}>{value => serverDetail(kit, value)}</Watch>) })

const serverRows = (kit: Kit, servers: Sig<ServerState[] | undefined>) =>
  reactView(
    <Watch source={servers.map(value => value?.length ?? 0)}>
      {count =>
        count
          ? kit.settingsSection(
              {},
              reactView(
                <Rows<ServerState> items={servers.map(value => value ?? [])} identify={server => server.name}>
                  {server => serverRow(kit, server)}
                </Rows>,
              ),
            )
          : kit.emptyState({ text: 'None. Add them under [plugins.mcp.servers.<name>] in sand.toml.' })
      }
    </Watch>,
  )

export const serversPage = (kit: Kit, servers: Sig<ServerState[] | undefined>, onMount?: () => (() => void) | void) =>
  reactView(
    <div className="flex flex-col gap-6" ref={node => (node ? onMount?.() : undefined)}>
      <Watch source={servers.map(value => value === undefined)}>{loading => (loading ? kit.loadingState() : serverRows(kit, servers))}</Watch>
    </div>,
  )
