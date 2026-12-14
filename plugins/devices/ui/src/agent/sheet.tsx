import type { AgentAccess, AgentPairing, ShareLink } from '@sand/devices-contract'
import type { SheetSpec } from '@sand/ui-shell/contract'
import { errorMessage, oneLine } from '@sand/util'
import { reactView } from '@sand/device-screen/web'
import { sig, useSignal } from '@sand/reactive'
import { Button, Input } from '@sand/ui'
import { useState } from 'react'
import { CopyBox, Options, ErrorLine, SheetBody } from '../shared/parts'
import type { Ui } from '../ui'

const reachWords: Record<ShareLink['route']['kind'], string> = {
  tailscale: 'From your other machines over Tailscale',
  lan: 'From machines on your home network',
  local: 'From this PC only',
}

const claudeCommand = (url: string, token: string) => `claude mcp add --transport http sand ${url} --header "Authorization: Bearer ${token}"`

export const agentSheet = (ui: Ui, close: () => void): SheetSpec => {
  const pairing = sig<AgentPairing | undefined>(undefined)
  function Agent() {
    const [name, setName] = useState('')
    const [access, setAccess] = useState<AgentAccess>('read')
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const made = useSignal(pairing)
    if (made) {
      const { device, links, token } = made
      return (
        <SheetBody>
          <p>Give {device.name} the URL and token. The token is shown only now; remove the agent to revoke it.</p>
          {links.map(link => (
            <div key={link.url}>
              {reachWords[link.route.kind]}
              <CopyBox text={link.url} />
            </div>
          ))}
          <div>
            Token
            <CopyBox text={token} />
          </div>
          {links[0] && (
            <div>
              For Claude Code, run
              <CopyBox text={claudeCommand(links[0].url, token)} />
            </div>
          )}
        </SheetBody>
      )
    }
    return (
      <SheetBody>
        <form
          className="flex flex-col gap-4"
          onSubmit={async event => {
            event.preventDefault()
            const chosen = oneLine(name).trim()
            if (!chosen || busy) return
            setBusy(true)
            setError('')
            try {
              pairing.set(await ui.data.devices.addAgent(chosen, access))
            } catch (error) {
              setError(`Couldn’t add the agent: ${errorMessage(error)}`)
              setBusy(false)
            }
          }}
        >
          <p>An agent such as Claude Code or Codex on another machine can use your threads over MCP with its own token.</p>
          <label>
            Name
            <Input placeholder="Claude Code on the laptop" value={name} onChange={event => setName(event.target.value)} />
          </label>
          <div>
            It may
            <Options<AgentAccess>
              label="What the agent may do"
              value={access}
              select={setAccess}
              items={[
                { value: 'read', label: 'Read threads' },
                { value: 'operate', label: 'Start and message threads' },
              ]}
            />
            <small>Either way it works on all your PCs.</small>
          </div>
          {error && <ErrorLine text={error} />}
          <Button variant="primary" type="submit" disabled={busy || !name.trim()}>
            Add agent
          </Button>
        </form>
      </SheetBody>
    )
  }
  return {
    label: 'Add an agent',
    look: 'bare',
    title: () => (pairing.get() ? 'Agent added' : 'Add an agent'),
    body: () => reactView(<Agent />),
    onClose: close,
  }
}
