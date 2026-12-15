import { useComputed, useSignal } from '@sand/reactive'
import { Banner, Button } from '@sand/ui'
import type { Ui } from '../ui'
import type { ConnectionState, Trouble } from './state'

const waiting = new Set<Trouble>(['checking', 'catching-up', 'trying'])

function Connection({ ui, state }: { ui: Ui; state: ConnectionState }) {
  const trouble = useSignal(state.trouble) ?? 'trying'
  const connecting = waiting.has(trouble)
  const headline = useComputed(state.headline)
  const detail = useComputed(state.detail)
  return (
    <Banner
      tone={connecting ? 'neutral' : trouble === 'blocked' ? 'danger' : 'warning'}
      title={headline}
      action={
        <>
          {(!connecting || trouble === 'trying') && (
            <Button size="sm" onClick={() => ui.ctx.pcs.retry(state.pc.get())}>
              Retry now
            </Button>
          )}
          {!connecting && (
            <Button
              size="sm"
              variant="ghost"
              onFocus={ui.open.prefetch.why}
              onPointerEnter={ui.open.prefetch.why}
              onClick={() => ui.open.why(state.pc.get())}
            >
              Why?
            </Button>
          )}
        </>
      }
    >
      {!connecting && detail}
    </Banner>
  )
}
export const connectionBanner = (ui: Ui, state: ConnectionState) => <Connection ui={ui} state={state} />
