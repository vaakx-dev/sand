import { actionButton, compactEmpty, emptyState, infoCard, overlayBox, streamStage, textField } from '@sand/device-screen/web'
import type { Kit } from '@sand/ui-kit/contract'
import { canvas, derive, div, dynamicChild, img, list, show } from '@vaakx-dev/vrui'
import type { UiNode } from '../contract'
import { exceedsTapSlop, keyToControlAction, pointerFinishAction, toDevicePoint, wheelToControlAction, type DragOrigin } from './input'
import type { AndroidStore } from './store'
import type { StreamController } from './stream'

interface CanvasParts {
  kit: Kit
  store: AndroidStore
  stream: StreamController
  compact?: boolean
}

const drawVideoFrame = (surface: HTMLCanvasElement, frame: VideoFrame) => {
  if (surface.width !== frame.displayWidth || surface.height !== frame.displayHeight) {
    surface.width = frame.displayWidth
    surface.height = frame.displayHeight
  }
  const ctx2d = surface.getContext('2d')
  if (ctx2d) ctx2d.drawImage(frame, 0, 0, surface.width, surface.height)
  frame.close()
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

const emptyDeviceState = ({ kit, store }: CanvasParts) => {
  const address = { value: '' }
  return emptyState({
    kit,
    heading: 'No Android device running',
    summary: 'Boot an emulator below or connect a USB or wireless ADB device.',
    children: [
      show(
        () => store.avds.get().length > 0,
        () =>
          div(
            { class: 'flex w-64 flex-col gap-1.5' },
            list(
              store.avds,
              avd => avd.name,
              avd =>
                infoCard(
                  () => avd.get().target ?? (avd.get().api ? `API ${avd.get().api}` : 'AVD'),
                  () => avd.get().name,
                  actionButton({
                    label: 'Boot',
                    tone: 'primary',
                    onClick: () => void store.bootAvd(avd.get().name),
                  }),
                ),
            ),
          ),
      ),
      div(
        { class: 'flex w-64 items-center gap-1.5' },
        textField({
          placeholder: '192.168.1.20:5555',
          ariaLabel: 'Wireless ADB address',
          onInput: value => {
            address.value = value
          },
          onEnter: () => void store.connectWireless(address.value),
        }),
        actionButton({
          label: 'Connect',
          onClick: () => void store.connectWireless(address.value),
        }),
      ),
    ],
  })
}

const deviceCanvas = (parts: CanvasParts) => {
  const { kit, store, stream, compact } = parts
  const canvasEl = canvas({ class: 'block h-full w-full object-contain select-none' })
  const imgEl = img({ class: 'block h-full w-full object-contain select-none', alt: 'Android device screen', draggable: false })
  let drag: DragOrigin | undefined

  const boxOf = () => {
    const surface = stream.mode.get() === 'http' ? imgEl : canvasEl
    return surface.getBoundingClientRect()
  }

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

  const surface = div(
    { class: 'h-full w-full' },
    div({ class: () => ['h-full w-full', stream.mode.get() === 'http' ? 'hidden' : 'block'] }, canvasEl),
    div({ class: () => ['h-full w-full', stream.mode.get() === 'http' ? 'block' : 'hidden'] }, imgEl),
  )

  const overlay = show(
    () => !compact && store.overlayEnabled.get() && Boolean(store.uiSnapshot.get()),
    () =>
      div(
        { class: 'pointer-events-none absolute inset-0' },
        dynamicChild(
          derive(() => store.uiSnapshot.get()?.capturedAt ?? 0),
          () => {
            const snap = store.uiSnapshot.get()
            if (!snap || snap.width <= 0 || snap.height <= 0) return div({})
            return div(
              { class: 'pointer-events-none relative h-full w-full' },
              ...snap.nodes.map(node => nodeBox(node, snap.width, snap.height, ref => void store.tapRef(ref))),
            )
          },
        ),
      ),
  )

  const surfaceStage = () =>
    streamStage({
      kit,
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

  const view = div(
    { class: 'flex min-h-0 flex-1 flex-col' },
    dynamicChild(
      derive(() => Boolean(store.selectedSerial.get())),
      active => (active ? surfaceStage() : compact ? compactEmpty('No device') : emptyDeviceState(parts)),
    ),
  )

  return {
    view,
    drawFrame: (frame: VideoFrame) => drawVideoFrame(canvasEl, frame),
    setImageUrl: (url: string) => {
      imgEl.src = url
    },
  }
}

export { deviceCanvas }
