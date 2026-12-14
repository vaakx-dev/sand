import { DeviceRow, reactView } from '@sand/device-screen/web'
import type { Sig } from '@sand/reactive'
import { Button, Input, Switch } from '@sand/ui'
import { useState } from 'react'
import { askDecline, secretSave, type AskStatus, type SecretRequest } from '../../contract'
import { useTask } from '../task'
import { AskCard, CardHead, type CardContext, type Target } from './ask'

const savedNote = 'Saved encrypted as a login, which you can manage in Settings → Logins. It never shows in the chat, and agents use it without seeing it.'
const onceNote = 'Used once, then forgotten: it is never saved and never shows in the chat, and the agent uses it without seeing it.'

function Secret({ ctx, target, request }: { ctx: CardContext; target: Target; request: SecretRequest }) {
  const { site, once } = request
  const [username, setUsername] = useState('')
  const [value, setValue] = useState('')
  const [keep, setKeep] = useState(!once)
  const { busy, failure, run } = useTask()
  const ready = !busy && !!value && (!site || !!username)
  return (
    <form
      className="mb-3 flex min-w-0 flex-col gap-3 px-2 py-2"
      onSubmit={event => {
        event.preventDefault()
        if (!ready) return
        const values = site ? { username, password: value } : { value }
        void run(() => ctx.wire.call(secretSave, { ...target, save: keep, ...values }))
      }}
    >
      <CardHead glyph={site ? 'globe' : 'key'} label={request.title} site={site} reason={request.reason} />
      {site && (
        <Input
          autoComplete="username"
          aria-label={`Username for ${site}`}
          placeholder="Username or email"
          value={username}
          onChange={e => setUsername(e.target.value)}
          disabled={busy}
        />
      )}
      <Input
        type="password"
        autoComplete={site ? 'current-password' : 'off'}
        aria-label={site ? `Password for ${site}` : request.title}
        placeholder={site ? 'Password' : request.placeholder}
        value={value}
        onChange={e => setValue(e.target.value)}
        disabled={busy}
      />
      {failure && (
        <p role="alert" className="text-danger-400">
          {failure}
        </p>
      )}
      {once && (
        <DeviceRow title="Save for later" toggle>
          <Switch checked={keep} label="Save for later" disabled={busy} onCheckedChange={setKeep} />
        </DeviceRow>
      )}
      <p className="text-xs text-neutral-400">{keep ? savedNote : onceNote}</p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" disabled={busy} onClick={() => void run(() => ctx.wire.call(askDecline, target))}>
          Decline
        </Button>
        <Button type="submit" variant="primary" disabled={!ready}>
          {keep ? 'Save' : 'Send'}
        </Button>
      </div>
    </form>
  )
}
export const secretCard = (ctx: CardContext, answer: Sig<AskStatus | undefined>, session: string, request: SecretRequest) => {
  const target = { session, id: request.id }
  return reactView(
    <AskCard {...{ ctx, answer, target }} glyph="key" label={request.title} reason={request.reason}>
      <Secret {...{ ctx, target, request }} />
    </AskCard>,
  )
}
