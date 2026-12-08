import { actionButton, compactEmpty, emptyState, infoCard, overlayBox, streamStage } from '@sand/device-screen/web'
import type { Kit } from '@sand/ui-kit/contract'
import { derive, div, dynamicChild, img, list, p, show, sig } from '@vaakx-dev/vrui'
import type { IosEnv, IosUiNode } from '../contract'
import { exceedsTapSlop, keyToControlAction, pointerFinishAction, toDevicePoint, wheelToControlAction, type DragOrigin } from './input'
import type { IosStore } from './store'
import type { StreamController } from './stream'

interface CanvasParts {
  kit: Kit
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

function unsupportedEnvState(kit: Kit, store: IosStore, env: IosEnv) {
  const heading = env.platform !== 'darwin' ? 'iOS Simulator requires macOS' : 'Xcode Simulator unavailable'
  const summary =
    env.platform !== 'darwin'
      ? `Current host platform is ${env.platform}. Connect a macOS host with Xcode to boot and stream iOS Simulators.`
      : 'Install Xcode and at least one iOS Simulator runtime on this macOS host.'
  return emptyState({
    kit,
    heading,
    summary,
    children: [
      show(
        () => env.diagnostics.length > 0,
        () =>
          div(
            { class: 'flex w-64 flex-col gap-1 rounded-md border border-neutral-800 bg-neutral-900 p-2 text-left' },
            ...env.diagnostics.slice(0, 4).map(line => p({ class: 'break-words font-mono text-xs text-neutral-400' }, line)),
          ),
      ),
      actionButton({
        label: 'Recheck environment',
        onClick: () => {
          void store.refreshEnv(undefined, true)
          void store.refreshDevices()
        },
      }),
    ],
  })
}

function emptySimulatorState({ kit, store }: CanvasParts) {
  const available = derive(() => store.simulators.get().filter(sim => sim.available).slice(0, 6))
  return emptyState({
    kit,
    heading: 'No iOS Simulator booted',
    summary: 'Boot an Xcode Simulator below or open Simulator.app to start streaming.',
    children: [
      show(
        () => available.get().length > 0,
        () =>
          div(
            { class: 'flex w-64 flex-col gap-1.5' },
            list(
              available,
              sim => sim.udid,
              sim =>
                infoCard(
                  () => sim.get().runtimeName ?? sim.get().runtime,
                  () => sim.get().name,
                  actionButton({
                    label: 'Boot',
                    tone: 'primary',
                    onClick: () => void store.bootSimulator(sim.get().udid),
                  }),
                ),
            ),
          ),
      ),
      div(
        { class: 'flex items-center gap-1.5' },
        actionButton({
          label: 'Open Simulator.app',
          onClick: () => void store.openSimulatorApp(),
        }),
        actionButton({
          label: 'Refresh',
          onClick: () => void store.refreshDevices(),
        }),
      ),
    ],
  })
}

function simulatorCanvas(parts: CanvasParts) {
  const { kit, store, stream, compact } = parts
  const hasFrame = sig(false)
  const imgEl = img({
    class: () => (hasFrame.get() ? 'block h-full w-full object-contain select-none' : 'hidden'),
    alt: 'iOS Simulator screen',
    draggable: false,
  })
  let drag: DragOrigin | undefined

  function boxOf() {
    return imgEl.getBoundingClientRect()
  }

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

  const overlay = show(
    () => !compact && store.overlayEnabled.get() && Boolean(store.uiSnapshot.get()),
    () =>
      dynamicChild(store.uiSnapshot, snap => {
        if (!snap || snap.width <= 0 || snap.height <= 0) return div({ class: 'hidden' })
        return div(
          { class: 'pointer-events-none absolute inset-0' },
          ...snap.nodes.map(node => nodeOverlay(node, snap.width, snap.height, ref => void store.tapRef(ref))),
        )
      }),
  )

  const stage = streamStage({
    kit,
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
    surface: imgEl,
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

  const viewState = derive(() => {
    if (store.selectedUdid.get()) return 'stream' as const
    const env = store.env.get()
    if (env && !env.supported) return 'unsupported' as const
    return 'empty' as const
  })

  const view = dynamicChild(viewState, state => {
    if (state === 'stream') return stage
    if (compact) return compactEmpty('No simulator')
    if (state === 'unsupported') {
      const env = store.env.get()
      if (env) return unsupportedEnvState(kit, store, env)
    }
    return emptySimulatorState(parts)
  })

  return {
    view,
    setImageUrl: (url: string) => {
      imgEl.src = url
      hasFrame.set(true)
    },
  }
}

export { simulatorCanvas }
