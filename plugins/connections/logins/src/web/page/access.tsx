import { DeviceRow, DeviceSection } from '@sand/device-screen/web'
import { type AgentSummary } from '@sand/agents/contract'
import { useState, useEffect } from 'react'
import { effect, useComputed } from '@sand/reactive'
import { Button, CheckRow, Switch } from '@sand/ui'
import type { Login } from '../../contract'
import { useTask } from '../task'
import type { LoginPatch, PageParts } from './model'

const toggled = (list: string[], id: string) => (list.includes(id) ? list.filter(other => other !== id) : [...list, id])

function ThreadRow({ parts, id, remove }: { parts: PageParts; id: string; remove(): void }) {
  const title = useComputed(() => parts.threads()?.get(id)?.info.title || 'Untitled thread')
  return (
    <DeviceRow title={title}>
      <Button size="sm" variant="ghost" onClick={remove}>
        Remove
      </Button>
    </DeviceRow>
  )
}
export function Access({ parts, login }: { parts: PageParts; login: Login }) {
  const { busy, failure, run } = useTask()
  const change = (patch: LoginPatch) => void run(() => parts.model.change(login.id, patch))
  const [listed, setListed] = useState<AgentSummary[]>()
  useEffect(
    () =>
      effect(() => {
        setListed(
          parts
            .agents()
            ?.filter(agent => agent.role === 'bot')
            .sort((a, b) => a.created - b.created),
        )
      }),
    [parts],
  )
  return (
    <>
      <DeviceSection title="Bots that can use it">
        <DeviceRow title="Ask me every time" toggle>
          <Switch checked={login.ask} label="Ask me every time" disabled={busy} onCheckedChange={ask => change({ ask })} />
        </DeviceRow>
        {listed?.map(agent => (
          <CheckRow
            key={agent.id}
            label={agent.name}
            checked={login.bots.includes(agent.id)}
            disabled={busy}
            onChange={() => change({ bots: toggled(login.bots, agent.id) })}
          />
        ))}
        {listed?.length === 0 && <p>No bots yet.</p>}
        {failure && (
          <p role="alert" className="text-danger-400">
            {failure}
          </p>
        )}
      </DeviceSection>
      {login.threads.length > 0 && (
        <DeviceSection title="Threads it was given to">
          {login.threads.map(id => (
            <ThreadRow key={id} parts={parts} id={id} remove={() => change({ threads: login.threads.filter(other => other !== id) })} />
          ))}
        </DeviceSection>
      )}
    </>
  )
}
