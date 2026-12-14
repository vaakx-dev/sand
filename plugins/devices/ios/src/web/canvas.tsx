import { imageStream, actionButton, compactEmpty, emptyState, infoCard, overlayBox, streamStage } from '@sand/device-screen/web'
import { DomBridge } from '@sand/ui'
import { useSignal } from '@sand/reactive'
import { Fragment } from 'react'
import type { IosEnv, IosUiNode } from '../contract'
import { exceedsTapSlop, keyToControlAction, pointerFinishAction, toDevicePoint, wheelToControlAction, type DragOrigin } from './input'
import type { IosStore } from './store'
import type { StreamController } from './stream'

interface CanvasParts {
  store: IosStore
  stream: StreamController
  compact?: boolean
}

function nodeOverlay(node: IosUiNode, width: number, height: number, onTap: (ref: string) => void) {
  const label = node.label ?? node.title ?? node.value
  return overlayBox({
    ref: node.ref,
    title: `${node.ref} · ${node.role}${label ? ` "${label}"` : ''}`,
    leftPct: (node.bounds.x / width) * 100,
    topPct: (node.bounds.y / height) * 100,
    widthPct: (node.bounds.width / width) * 100,
    heightPct: (node.bounds.height / height) * 100,
    onTap: () => onTap(node.ref),
  })
}

function unsupportedEnvState(store: IosStore, env: IosEnv) {
  const heading = env.platform !== 'darwin' ? 'iOS Simulator requires macOS' : 'Xcode Simulator unavailable'
  const summary =
    env.platform !== 'darwin'
      ? `Current host platform is ${env.platform}. Connect a macOS host with Xcode to boot and stream iOS Simulators.`
      : 'Install Xcode and at least one iOS Simulator runtime on this macOS host.'
  return emptyState({
    heading,
    summary,
    children: (
      <>
        {env.diagnostics.length > 0 && (
          <div className="flex w-64 flex-col gap-1 rounded-md border border-neutral-800 bg-neutral-900 p-2 text-left">
            {env.diagnostics.slice(0, 4).map(line => (
              <p key={line} className="break-words font-mono text-xs text-neutral-400">
                {line}
              </p>
            ))}
          </div>
        )}
        {actionButton({
          label: 'Recheck environment',
          onClick: () => {
            void store.refreshEnv(undefined, true)
            void store.refreshDevices()
          },
        })}
      </>
    ),
  })
}
function Empty({ store }: CanvasParts) {
  const available = useSignal(store.simulators)
    .filter(sim => sim.available)
    .slice(0, 6)
  return emptyState({
    heading: 'No iOS Simulator booted',
    summary: 'Boot an Xcode Simulator below or open Simulator.app to start streaming.',
    children: (
      <>
        {available.length > 0 && (
          <div className="flex w-64 flex-col gap-1.5">
            {available.map(sim => (
              <Fragment key={sim.udid}>
                {infoCard(
                  sim.runtimeName ?? sim.runtime,
                  sim.name,
                  actionButton({ label: 'Boot', tone: 'primary', onClick: () => void store.bootSimulator(sim.udid) }),
                )}
              </Fragment>
            ))}
          </div>
        )}
        <div className="flex items-center gap-1.5">
          {actionButton({ label: 'Open Simulator.app', onClick: () => void store.openSimulatorApp() })}
          {actionButton({ label: 'Refresh', onClick: () => void store.refreshDevices() })}
        </div>
      </>
    ),
  })
}

function simulatorCanvas(parts: CanvasParts) {
  const { store, stream, compact } = parts
  const { mount, boxOf, setImageUrl } = imageStream('iOS Simulator screen')
  let drag: DragOrigin | undefined

  function onPointerDown(event: PointerEvent) {
    if (event.button !== 0) return
    const target = event.currentTarget as HTMLElement
    target.focus()
    target.setPointerCapture?.(event.pointerId)
    const point = toDevicePoint(event.clientX, event.clientY, boxOf(), stream.size.get())
    if (!point) return
    drag = { clientX: event.clientX, clientY: event.clientY, point, startedAt: performance.now(), moved: false }
  }

  function onPointerMove(event: PointerEvent) {
    if (!drag) return
    if (!drag.moved && exceedsTapSlop(drag, event.clientX, event.clientY)) drag.moved = true
  }

  function onPointerUp(event: PointerEvent) {
    if (!drag) return
    const origin = drag
    drag = undefined
    const point = toDevicePoint(event.clientX, event.clientY, boxOf(), stream.size.get()) ?? origin.point
    void stream.sendControl(pointerFinishAction(origin, point, performance.now()))
  }

  function onWheel(event: WheelEvent) {
    event.preventDefault()
    const action = wheelToControlAction(event, boxOf(), stream.size.get())
    if (action) void stream.sendControl(action)
  }

  function onKeyDown(event: KeyboardEvent) {
    const action = keyToControlAction(event)
    if (!action) return
    event.preventDefault()
    void stream.sendControl(action)
  }

  function onPaste(event: ClipboardEvent) {
    const text = event.clipboardData?.getData('text')
    if (!text) return
    event.preventDefault()
    void stream.sendControl({ type: 'text', text })
  }

  function Overlay() {
    const enabled = useSignal(store.overlayEnabled)
    const snap = useSignal(store.uiSnapshot)
    if (!enabled || !snap || snap.width <= 0 || snap.height <= 0) return null
    return (
      <div className="pointer-events-none absolute inset-0">
        {snap.nodes.map(node => nodeOverlay(node, snap.width, snap.height, ref => void store.tapRef(ref)))}
      </div>
    )
  }
  const surface = <DomBridge className="h-full w-full" mount={mount} />
  const overlay = compact ? null : <Overlay />
  const stage = streamStage({
    ariaLabel: 'iOS Simulator live screen',
    compact,
    size: () => stream.size.get(),
    connecting: () => stream.mode.get() === 'connecting',
    hasError: () => stream.mode.get() === 'error',
    errorText: () => stream.error.get() ?? 'Stream unavailable',
    onRetry: () => {
      const udid = store.selectedUdid.get()
      if (udid) void stream.start(udid)
    },
    warning: () => stream.warning.get(),
    onDismissWarning: () => stream.clearWarning(),
    badgeText: () => {
      const mode = stream.mode.get()
      if (mode === 'ws') return 'WS'
      if (mode === 'http') return 'HTTP'
      return undefined
    },
    surface,
    overlay,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel: () => {
      drag = undefined
    },
    onWheel,
    onKeyDown,
    onPaste,
  })

  function View() {
    const udid = useSignal(store.selectedUdid)
    const env = useSignal(store.env)
    if (udid) return stage
    if (compact) return compactEmpty('No simulator')
    if (env && !env.supported) return unsupportedEnvState(store, env)
    return <Empty {...parts} />
  }
  return {
    view: <View />,
    setImageUrl,
  }
}

export { simulatorCanvas }
