import { EmptyState, useSandTheme } from '@sand/ui'
import { errorMessage } from '@sand/util'
import { type ReactNode, useEffect, useState } from 'react'

type Settled<T> = { kind: 'loading' } | { kind: 'ready'; value: T } | { kind: 'failed'; error: string }

export function Awaited<T>({
  pending,
  failure,
  shown,
}: {
  pending: Promise<T>
  failure: string
  shown(value: T): ReactNode
}) {
  const { tokens } = useSandTheme()
  const [state, setState] = useState<Settled<T>>({ kind: 'loading' })

  useEffect(() => {
    let active = true
    setState({ kind: 'loading' })
    pending.then(
      value => {
        if (active) setState({ kind: 'ready', value })
      },
      (error: unknown) => {
        if (active) setState({ kind: 'failed', error: `${failure}: ${errorMessage(error)}` })
      },
    )
    return () => {
      active = false
    }
  }, [pending, failure])

  if (state.kind === 'ready') return <>{shown(state.value)}</>
  if (state.kind === 'failed') return <EmptyState title={state.error} />
  return <div style={{ padding: 16, fontSize: 12, color: tokens.colorMuted }}>Loading…</div>
}
