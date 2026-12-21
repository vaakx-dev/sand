import type { Kit } from '@sand/ui-kit/contract'
import { settingMark } from '@sand/settings/contract'
import { type Sig, useSignal } from '@sand/reactive'
import { DeviceRow, DeviceSection } from '@sand/device-screen/web'
import { Button, Input } from '@sand/ui'
import { useEffect, useState } from 'react'
import type { SshConnectOptions, SshLinkState, SshMachines, SshState } from '../contract'

interface Run {
  text: string
  failed: boolean
}

const stateWords: Record<SshLinkState, string> = {
  connected: 'Connected',
  connecting: 'Connecting…',
  'needs-you': 'Needs you',
  failed: 'Can’t connect',
}

const aborted = (error: unknown) => error instanceof DOMException && error.name === 'AbortError'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

interface SectionProps {
  kit: Kit
  ssh: SshMachines
  state: Sig<SshState>
  onMount: () => () => void
}

function SshSection({ kit, ssh, state, onMount }: SectionProps) {
  useEffect(onMount, [onMount])
  const { machines, hosts } = useSignal(state)
  const [runs, setRuns] = useState<Record<string, Run | undefined>>({})
  const [typed, setTyped] = useState('')
  const start = async (key: string, task: (options: SshConnectOptions) => Promise<unknown>) => {
    const set = (run?: Run) => setRuns(all => ({ ...all, [key]: run }))
    const progress = (text: string) => set({ text, failed: false })
    progress('Starting…')
    try {
      await task({ progress })
      set()
      return true
    } catch (error) {
      set(aborted(error) ? undefined : { text: messageOf(error), failed: true })
      return false
    }
  }
  const status = (key: string, fallback?: Run) => {
    const run = runs[key] ?? fallback
    if (!run) return null
    return (
      <div role="status" className={run.failed ? 'text-danger-400' : undefined} title={run.text}>
        {run.text}
      </div>
    )
  }
  const running = (key: string) => runs[key]?.failed === false
  const submit = async () => {
    const host = typed.trim()
    if (host && !running('typed') && (await start('typed', options => ssh.connect(host, options)))) setTyped(value => (value === typed ? '' : value))
  }
  return (
    <DeviceSection title="SSH" {...settingMark('ssh')}>
      {machines.map(({ pc, name, target, state, error }) => {
        const broken = state === 'failed' || state === 'needs-you'
        const text = stateWords[state] + (broken && error ? ` · ${error}` : '')
        return (
          <DeviceRow
            key={pc}
            title={name}
            detail={
              <>
                {target}
                {status(pc, { text, failed: state === 'failed' })}
              </>
            }
          >
            {broken && (
              <Button size="sm" variant="ghost" disabled={running(pc)} onClick={() => void start(pc, options => ssh.reconnect(pc, options))}>
                Reconnect
              </Button>
            )}
            {kit.confirmButton({
              disabled: () => running(pc),
              action: {
                id: 'disconnect', label: broken ? 'Remove' : 'Disconnect', danger: true,
                confirm: `Disconnect ${name} and forget its saved SSH connection?`,
                run: () => ssh.disconnect(pc),
              },
            })}
          </DeviceRow>
        )
      })}
      {hosts.map(({ id, name, target }) => (
        <DeviceRow
          key={id}
          title={name}
          detail={
            <>
              {target}
              {status(id)}
            </>
          }
        >
          <Button size="sm" variant="ghost" disabled={running(id)} onClick={() => void start(id, options => ssh.connect(id, options))}>
            Connect
          </Button>
        </DeviceRow>
      ))}
      <form
        className="flex flex-col gap-2 p-3"
        onSubmit={event => {
          event.preventDefault()
          void submit()
        }}
      >
        <div className="flex items-center gap-2">
          <Input
            value={typed}
            onChange={e => setTyped(e.target.value)}
            placeholder="user@host or alias"
            aria-label="SSH host"
            containerStyle={{ flex: 1, minWidth: 0 }}
          />
          <Button size="sm" type="submit" disabled={running('typed') || !typed.trim()}>
            Connect
          </Button>
        </div>
        {status('typed')}
      </form>
    </DeviceSection>
  )
}

export const sshSection = (kit: Kit, ssh: SshMachines, state: Sig<SshState>, onMount: SectionProps['onMount']) => (
  <SshSection kit={kit} ssh={ssh} state={state} onMount={onMount} />
)
