import { slot, reactView, Watch } from '@sand/web-client/web/contract'
import type { SshHost, SshMachines, SshPrompt } from '@sand/devices-ssh/contract'
import { errorMessage } from '@sand/util'
import { registerInScope, sig } from '@sand/reactive'
import type { ProjectsContext } from '../context'
import type { Step } from './run'

type Asking = { prompt: SshPrompt; answer: (value: string | null) => void }

const promptView = (ctx: ProjectsContext, { prompt, answer }: Asking) => {
  const { field, primaryAction, secondaryAction, sheetText, textInput } = ctx.kit
  if (prompt.confirm) {
    return reactView(
      <div className="flex flex-col gap-3">
        {slot(sheetText(prompt.text))}
        <div className="flex justify-end gap-2">
          {slot(secondaryAction({ type: 'button', onClick: () => answer(null) }, 'No'))}
          {slot(primaryAction({ type: 'button', autofocus: true, onClick: () => answer('yes') }, 'Yes'))}
        </div>
      </div>,
    )
  }
  const value = sig('')
  return reactView(
    <form
      className="flex flex-col gap-3"
      onSubmit={event => {
        event.preventDefault()
        event.stopPropagation()
        answer(value.get())
      }}
    >
      {slot(field({ label: prompt.text }, textInput({ type: prompt.secret ? 'password' : 'text', bindValue: value, autofocus: true }, 'md')))}
      <div className="flex justify-end gap-2">
        {slot(secondaryAction({ type: 'button', onClick: () => answer(null) }, 'Cancel'))}
        {slot(primaryAction({ type: 'submit' }, 'Continue'))}
      </div>
    </form>,
  )
}

export const connectStep = (
  ctx: ProjectsContext,
  machines: SshMachines,
  host: SshHost,
  done: (device: string) => void,
  failed: (message: string) => void,
): Step => {
  const { sheetText, spinner } = ctx.kit
  const lines = sig<string[]>([])
  const asking = sig<Asking | undefined>(undefined)
  const controller = new AbortController()
  registerInScope(() => controller.abort())
  const ask = (prompt: SshPrompt) =>
    new Promise<string | null>(resolve => {
      asking.set({
        prompt,
        answer: value => {
          asking.set(undefined)
          resolve(value)
        },
      })
    })
  void machines.connect(host.id, { progress: text => lines.update(list => [...list, text]), ask, signal: controller.signal }).then(
    device => controller.signal.aborted || done(device),
    (error: unknown) => controller.signal.aborted || failed(errorMessage(error)),
  )
  return {
    body: reactView(
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <Watch source={lines}>{list => <div className="flex flex-col gap-1">{slot(list.map(line => sheetText(line)))}</div>}</Watch>
          <Watch source={asking}>
            {current =>
              current ? null : (
                <div className="flex items-center gap-2">
                  {slot(spinner())}
                  {slot(sheetText('Connecting…'))}
                </div>
              )
            }
          </Watch>
        </div>
        <Watch source={asking}>{current => (current ? promptView(ctx, current) : null)}</Watch>
      </div>,
    ),
  }
}
