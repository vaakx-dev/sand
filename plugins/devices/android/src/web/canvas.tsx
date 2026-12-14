import { videoStream, actionButton, compactEmpty, emptyState, infoCard, overlayBox, streamStage, textField } from '@sand/device-screen/web'
import { DomBridge } from '@sand/ui'
import { useSignal } from '@sand/reactive'
import { Fragment, useRef } from 'react'
import type { UiNode } from '../contract'
import { exceedsTapSlop, keyToControlAction, pointerFinishAction, toDevicePoint, wheelToControlAction, type DragOrigin } from './input'
import type { AndroidStore } from './store'
import type { StreamController } from './stream'

interface CanvasParts {
  store: AndroidStore
  stream: StreamController
  compact?: boolean
}

const nodeBox = (node: UiNode, width: number, height: number, onTap: (ref: string) => void) =>
  overlayBox({
    ref: node.ref,
    title: `${node.ref} · ${node.role}${node.text ? ` "${node.text}"` : ''}`,
    leftPct: (node.bounds.left / width) * 100,
    topPct: (node.bounds.top / height) * 100,
    widthPct: ((node.bounds.right - node.bounds.left) / width) * 100,
    heightPct: ((node.bounds.bottom - node.bounds.top) / height) * 100,
    onTap: () => onTap(node.ref),
  })

function Empty({ store }: CanvasParts) {
  const address = useRef('')
  const avds = useSignal(store.avds)
  const connect = () => void store.connectWireless(address.current)
  return emptyState({
    heading: 'No Android device running',
    summary: 'Boot an emulator below or connect a USB or wireless ADB device.',
    children: (
      <>
        {avds.length > 0 && (
          <div className="flex w-64 flex-col gap-1.5">
            {avds.map(avd => (
              <Fragment key={avd.name}>
                {infoCard(
                  avd.target ?? (avd.api ? `API ${avd.api}` : 'AVD'),
                  avd.name,
                  actionButton({ label: 'Boot', tone: 'primary', onClick: () => void store.bootAvd(avd.name) }),
                )}
              </Fragment>
            ))}
          </div>
        )}
        <div className="flex w-64 items-center gap-1.5">
          {textField({
            placeholder: '192.168.1.20:5555',
            ariaLabel: 'Wireless ADB address',
            onInput: value => {
              address.current = value
            },
            onEnter: connect,
          })}
          {actionButton({ label: 'Connect', onClick: connect })}
        </div>
      </>
    ),
  })
}

const deviceCanvas = (parts: CanvasParts) => {
  const { store, stream, compact } = parts
  const { mount, boxOf, drawFrame, setImageUrl } = videoStream('Android device screen', () => stream.mode.get() === 'http')
  let drag: DragOrigin | undefined

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return
    const target = event.currentTarget as HTMLElement
    target.focus()
    target.setPointerCapture?.(event.pointerId)
    const point = toDevicePoint(event.clientX, event.clientY, boxOf(), stream.size.get())
    if (!point) return
    drag = { clientX: event.clientX, clientY: event.clientY, point, startedAt: performance.now(), moved: false }
    if (stream.mode.get() === 'h264') {
      void stream.sendControl({ type: 'touch', action: 'down', ...point })
    }
  }

  const onPointerMove = (event: PointerEvent) => {
    if (!drag) return
    if (!drag.moved && exceedsTapSlop(drag, event.clientX, event.clientY)) drag.moved = true
    if (stream.mode.get() !== 'h264' || !drag.moved) return
    const point = toDevicePoint(event.clientX, event.clientY, boxOf(), stream.size.get())
    if (point) void stream.sendControl({ type: 'touch', action: 'move', ...point })
  }

  const onPointerUp = (event: PointerEvent) => {
    if (!drag) return
    const origin = drag
    drag = undefined
    const point = toDevicePoint(event.clientX, event.clientY, boxOf(), stream.size.get()) ?? origin.point
    if (stream.mode.get() === 'h264') {
      void stream.sendControl({ type: 'touch', action: 'up', ...point })
      return
    }
    void stream.sendControl(pointerFinishAction(origin, point, performance.now()))
  }

  const onWheel = (event: WheelEvent) => {
    event.preventDefault()
    const action = wheelToControlAction(event, boxOf(), stream.size.get())
    if (action) void stream.sendControl(action)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    const action = keyToControlAction(event)
    if (!action) return
    event.preventDefault()
    void stream.sendControl(action)
  }

  const onPaste = (event: ClipboardEvent) => {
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
        {snap.nodes.map(node => nodeBox(node, snap.width, snap.height, ref => void store.tapRef(ref)))}
      </div>
    )
  }
  const surface = <DomBridge className="h-full w-full" mount={mount} />
  const overlay = compact ? null : <Overlay />
  const stage = streamStage({
    ariaLabel: 'Interactive Android device screen',
    compact,
    size: () => stream.size.get(),
    connecting: () => stream.mode.get() === 'connecting',
    hasError: () => stream.mode.get() === 'error',
    errorText: () => stream.error.get() ?? 'Stream unavailable',
    onRetry: () => {
      const serial = store.selectedSerial.get()
      if (serial) void stream.start(serial)
    },
    warning: () => stream.warning.get(),
    onDismissWarning: stream.clearWarning,
    badgeText: () => {
      const m = stream.mode.get()
      return m === 'h264' ? 'H.264' : m === 'http' ? 'HTTP' : undefined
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
    const serial = useSignal(store.selectedSerial)
    return <div className="flex min-h-0 flex-1 flex-col">{serial ? stage : compact ? compactEmpty('No device') : <Empty {...parts} />}</div>
  }
  return {
    view: <View />,
    drawFrame,
    setImageUrl,
  }
}

export { deviceCanvas }
