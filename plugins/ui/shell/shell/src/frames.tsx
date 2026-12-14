import { derive, effect, useComputed, useSignal } from '@sand/reactive'
import { DomBridge, HybridNode, isDomNode, useSandTheme } from '@sand/ui'
import { useCallback, useEffect, useMemo, useRef, type CSSProperties } from 'react'
import { AsideCard, AsideDrawer, AsidePanel, AsideToggles } from './aside'
import { Bar } from './bar'
import type { Route } from './contract'
import type { Model } from './model'
import type { Built } from './screens'

const fillStyle: CSSProperties = {
  display: 'flex',
  minHeight: 0,
  minWidth: 0,
  flex: 1,
  flexDirection: 'column',
}

function SidebarButton({ model }: { model: Model }) {
  const mount = useCallback(
    (container: HTMLDivElement) => {
      const btn = model.kit.iconButton(
        { title: 'Show the sidebar', 'aria-label': 'Show the sidebar', onClick: () => model.setDrawer(true) },
        model.kit.icon('sidebar'),
      )
      container.appendChild(btn)
      return () => btn.remove()
    },
    [model],
  )
  return <DomBridge mount={mount} style={{ display: 'contents' }} />
}

function BackButton({ model, onBack }: { model: Model; onBack: () => void }) {
  const mount = useCallback(
    (container: HTMLDivElement) => {
      const btn = model.kit.backButton({ onClick: onBack })
      container.appendChild(btn)
      return () => btn.remove()
    },
    [model.kit, onBack],
  )
  return <DomBridge mount={mount} style={{ display: 'contents' }} />
}

function SyncScreenMain({ model, built }: { model: Model; built: Built }) {
  const hostRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let mounted: Node | undefined
    const stop = effect(() => {
      const next = model.screen()?.main
      if (isDomNode(next)) {
        if (mounted !== next) {
          if (mounted && mounted.parentNode === host) host.removeChild(mounted)
          if (next.parentNode !== host) host.appendChild(next)
          mounted = next
        }
      } else if (mounted) {
        if (mounted.parentNode === host) host.removeChild(mounted)
        mounted = undefined
      }
    })
    return () => {
      stop()
      if (mounted && mounted.parentNode === host) host.removeChild(mounted)
    }
  }, [model])

  return (
    <div ref={hostRef} style={{ display: 'contents' }}>
      {isDomNode(built.main) ? null : <HybridNode value={built.main} />}
    </div>
  )
}

export function DeskFrames({ model, built }: { model: Model; built: Built }) {
  const { tokens } = useSandTheme()
  const state = useSignal(model.state)
  const roomy = useSignal(model.roomy)
  const back = useComputed(() => model.backOf(built))

  return (
    <div style={{ display: 'flex', minHeight: 0, minWidth: 0, flex: 1 }}>
      <section data-part="main" style={{ ...fillStyle, position: 'relative' }}>
        <Bar
          style={{
            borderBottom: `1px solid ${tokens.borderColor}`,
            paddingLeft: state !== 'drawer' && !back ? 16 : 8,
          }}
        >
          {state === 'drawer' ? <SidebarButton model={model} /> : null}
          {back ? <BackButton model={model} onBack={back} /> : null}
          {built.column ? (
            <div style={{ display: 'flex', minWidth: 0, flex: 1 }}>
              <div className={model.kit.bodyColumn} style={{ display: 'flex', flex: 1, minWidth: 0 }}>
                <span style={{ display: 'flex', minWidth: 0, flex: 1, alignItems: 'center', gap: 8 }}>
                  <HybridNode value={built.head} />
                </span>
              </div>
            </div>
          ) : (
            <span style={{ display: 'flex', minWidth: 0, flex: 1, alignItems: 'center', gap: 8 }}>
              <HybridNode value={built.head} />
            </span>
          )}
          <AsideToggles model={model} asides={model.toggleAsides} />
        </Bar>
        <div style={{ ...fillStyle, paddingRight: roomy ? 320 : 0 }}>
          <SyncScreenMain model={model} built={built} />
        </div>
        <AsideDrawer model={model} />
        <AsideCard model={model} />
      </section>
      <AsidePanel model={model} />
    </div>
  )
}

export function PhoneFrame({ model, built, route }: { model: Model; built: Built | undefined; route: () => Route }) {
  const { tokens } = useSandTheme()
  const back = useComputed(() => model.backOf(built))
  const asides = useMemo(() => derive(() => model.toggleAsidesOf(route())), [model, route])

  return (
    <section data-part="main" style={fillStyle}>
      <Bar style={{ borderBottom: `1px solid ${tokens.borderColor}` }}>
        {back ? <BackButton model={model} onBack={back} /> : <SidebarButton model={model} />}
        {built ? (
          <span style={{ display: 'flex', minWidth: 0, flex: 1, alignItems: 'center', gap: 8 }}>
            <HybridNode value={built.head} />
          </span>
        ) : (
          <div style={{ flex: 1 }} />
        )}
        <AsideToggles model={model} asides={asides} />
      </Bar>
      <div style={fillStyle}>{built ? <HybridNode value={built.main} /> : null}</div>
    </section>
  )
}
