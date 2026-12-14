import { wire } from '@sand/devices-contract'
import { effect, untrack, useSignal } from '@sand/reactive'
import { Banner, Button } from '@sand/ui'
import { place } from '@sand/ui-shell/contract'
import { definePlugin } from 'drydock'
import { safeSource, type SafeSource } from './source'

function SafeModeBanner({ source }: { source: SafeSource }) {
  const busy = useSignal(source.busy)
  return (
    <Banner
      tone="warning"
      title="Safe mode is on, so only built-in plugins are running. Leave it to load your own plugins again."
      action={
        <Button size="sm" variant="default" disabled={busy} onClick={() => void source.leave()}>
          Leave safe mode
        </Button>
      }
    />
  )
}

export default definePlugin({
  name: 'safe-mode',
  description: 'Shows when sand runs in safe mode and lets you leave it',
  inject: { wire },
  apply(ctx) {
    const source = safeSource(ctx)
    ctx.effect(() =>
      effect(() => {
        if (!source.safe.get()) return
        const remove = untrack(() => place(ctx, 'top', () => <SafeModeBanner source={source} />, -2))
        return () => void remove()
      }),
    )
  },
})
