import { reactView } from '@sand/device-screen/web'
import { listen } from '@sand/reactive'
import { Button, Input } from '@sand/ui'
import { shell } from '@sand/ui-shell/contract'
import type { Context } from 'drydock'
import type { SshPrompt } from '../contract'

type Answer = (value: string | null) => void

function Prompt({ prompt, answer }: { prompt: SshPrompt; answer: Answer }) {
  return (
    <form
      className="flex flex-col gap-4 p-4"
      onSubmit={event => {
        event.preventDefault()
        answer(prompt.confirm ? 'yes' : String(new FormData(event.currentTarget).get('answer')))
      }}
    >
      {prompt.confirm ? (
        <p>{prompt.text}</p>
      ) : (
        <label className="flex flex-col gap-2">
          {prompt.text}
          <Input name="answer" type={prompt.secret ? 'password' : 'text'} autoFocus />
        </label>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" onClick={() => answer(prompt.confirm ? 'no' : null)}>
          {prompt.confirm ? 'No' : 'Cancel'}
        </Button>
        <Button type="submit" variant="primary" autoFocus={prompt.confirm}>
          {prompt.confirm ? 'Yes' : 'Continue'}
        </Button>
      </div>
    </form>
  )
}

export const askSheet = (ctx: Context) => (prompt: SshPrompt, signal: AbortSignal) =>
  new Promise<string | null>(resolve => {
    const frame = ctx.get(shell)
    if (!frame || signal.aborted) return resolve(null)
    let done = false
    const answer: Answer = value => {
      if (done) return
      done = true
      unlisten()
      sheet.close()
      resolve(value)
    }
    const close = () => answer(null)
    const sheet = frame.sheet({
      label: 'SSH',
      look: 'bare',
      size: 'sm',
      title: 'SSH',
      body: () => [reactView(<Prompt prompt={prompt} answer={answer} />)],
      onClose: close,
    })
    const unlisten = listen(signal, 'abort', close, { once: true })
  })
