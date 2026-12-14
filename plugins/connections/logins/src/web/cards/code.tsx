import { reactView } from '@sand/device-screen/web'
import type { Sig } from '@sand/reactive'
import { Button, Input } from '@sand/ui'
import { useState } from 'react'
import { askDecline, codeAnswer, type AskStatus, type CodeRequest } from '../../contract'
import { useTask } from '../task'
import { AskCard, CardHead, type CardContext, type Target } from './ask'

function Code({ ctx, target, request }: { ctx: CardContext; target: Target; request: CodeRequest }) {
  const [code, setCode] = useState('')
  const { busy, failure, run } = useTask()
  const send = (answer: { code: string } | { approved: true }) => void run(() => ctx.wire.call(codeAnswer, { ...target, ...answer }))
  return (
    <form
      className="mb-3 flex min-w-0 flex-col gap-3 px-2 py-2"
      onSubmit={event => {
        event.preventDefault()
        if (code.trim()) send({ code: code.trim() })
      }}
    >
      <CardHead glyph="shield" label={request.name} site={request.site} reason={request.prompt} />
      <Input
        inputMode="numeric"
        autoComplete="one-time-code"
        enterKeyHint="send"
        aria-label={`Sign-in code for ${request.name}`}
        placeholder="Code"
        value={code}
        onChange={e => setCode(e.target.value)}
        disabled={busy}
        autoFocus
      />
      {failure && (
        <p role="alert" className="text-danger-400">
          {failure}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" disabled={busy} onClick={() => void run(() => ctx.wire.call(askDecline, target))}>
          Cancel
        </Button>
        <Button type="button" disabled={busy} onClick={() => send({ approved: true })}>
          Approved in my app
        </Button>
        <Button type="submit" variant="primary" disabled={busy || !code.trim()}>
          Send code
        </Button>
      </div>
    </form>
  )
}
export const codeCard = (ctx: CardContext, answer: Sig<AskStatus | undefined>, session: string, request: CodeRequest) => {
  const target = { session, id: request.id }
  return reactView(
    <AskCard {...{ ctx, answer, target }} glyph="shield" label={`${request.name} sign-in code`} reason={request.prompt}>
      <Code {...{ ctx, target, request }} />
    </AskCard>,
  )
}
