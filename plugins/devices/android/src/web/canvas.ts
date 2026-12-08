import type { Kit } from '@sand/ui-kit/contract'
import { button, canvas, derive, div, dynamicChild, img, list, p, show, span } from '@vaakx-dev/vrui'
import type { UiNode } from '../contract'
import { actionButton, infoCard, textField } from './controls'
import { exceedsTapSlop, keyToControlAction, pointerFinishAction, toDevicePoint, wheelToControlAction, type DragOrigin } from './input'
import type { StreamController } from './stream'
import type { AndroidStore } from './store'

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

const overlayBox = (node: UiNode, width: number, height: number, onTap: (ref: string) => void) => {
  const left = (node.bounds.left / width) * 100
  const top = (node.bounds.top / height) * 100
  const w = ((node.bounds.right - node.bounds.left) / width) * 100
  const h = ((node.bounds.bottom - node.bounds.top) / height) * 100
  return button(
    {
      type: 'button',
      title: `${node.ref} · ${node.role}${node.text ? ` "${node.text}"` : ''}`,
      class: 'pointer-events-auto absolute border border-warning-400/80 bg-warning-400/10 hover:bg-warning-400/25',
      style: { left: `${left}%`, top: `${top}%`, width: `${w}%`, height: `${h}%` },
      onClick: event => {
        event.stopPropagation()
        onTap(node.ref)
      },
    },
    span(
      {
        class: 'absolute left-0 top-0 rounded bg-warning-400 px-1 text-xs leading-none font-semibold text-neutral-900 tabular-nums',
        style: { transform: 'translateY(-100%)' },
      },
      node.ref,
    ),
  )
}

const emptyDeviceState = ({ kit, store }: CanvasParts) => {
  const address = { value: '' }
  return div(
    { class: 'flex flex-1 flex-col items-center justify-center gap-3 p-4 text-center' },
    span({ class: 'inline-flex h-10 w-10 items-center justify-center rounded-lg bg-neutral-800 text-neutral-200' }, kit.icon('smartphone', 'lg')),
    div(
      { class: 'flex flex-col gap-1' },
      span({ class: 'text-xs font-semibold text-neutral-100' }, 'No Android device running'),
      p({ class: 'w-64 text-xs text-neutral-400' }, 'Boot an emulator below or connect a USB or wireless ADB device.'),
    ),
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
  )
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

  const surfaceStage = () =>
    div(
      {
        tabIndex: 0,
        role: 'application',
        'aria-label': 'Interactive Android screen',
        class:
          'relative flex min-h-0 flex-1 cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-neutral-800 bg-neutral-950 outline-none focus-visible:ring-2 focus-visible:ring-neutral-600',
        style: { containerType: 'size' },
        onPointerDown,
        onPointerMove,
        onPointerUp,
        onPointerCancel: () => {
          drag = undefined
        },
        onWheel,
        onKeyDown,
        onPaste,
      },
      div(
        {
          class: 'relative overflow-hidden',
          style: () => {
            const { width, height } = stream.size.get()
            const w = Math.max(width, 1)
            const h = Math.max(height, 1)
            return {
              width: `min(100%, calc(100cqh * ${w} / ${h}))`,
              height: `min(100%, calc(100cqw * ${h} / ${w}))`,
            }
          },
        },
        div(
          { class: () => ['h-full w-full', stream.mode.get() === 'http' ? 'hidden' : 'block'] },
          canvasEl,
        ),
        div(
          { class: () => ['h-full w-full', stream.mode.get() === 'http' ? 'block' : 'hidden'] },
          imgEl,
        ),
        show(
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
                    ...snap.nodes.map(node => overlayBox(node, snap.width, snap.height, ref => void store.tapRef(ref))),
                  )
                },
              ),
            ),
        ),
      ),
      show(
        () => stream.mode.get() === 'connecting',
        () =>
          div(
            { class: 'pointer-events-none absolute inset-0 flex items-center justify-center bg-neutral-950/70' },
            span({ class: 'rounded-md bg-neutral-900 px-2 py-1 text-xs text-neutral-200' }, 'Connecting stream…'),
          ),
      ),
      show(
        () => stream.mode.get() === 'error',
        () =>
          div(
            { class: 'absolute inset-0 flex flex-col items-center justify-center gap-2 bg-neutral-950/85 p-3 text-center' },
            p({ class: 'text-xs text-danger-400' }, () => stream.error.get() ?? 'Stream unavailable'),
            actionButton({
              label: 'Retry stream',
              onClick: () => {
                const serial = store.selectedSerial.get()
                if (serial) void stream.start(serial)
              },
            }),
          ),
      ),
      show(
        () => Boolean(stream.warning.get()) && !compact,
        () =>
          div(
            {
              class:
                'absolute right-2 bottom-2 left-2 flex items-center justify-between gap-2 rounded-md border border-warning-500/40 bg-neutral-900/95 px-2 py-1.5 text-xs text-warning-300',
            },
            span({ class: 'min-w-0 flex-1' }, () => stream.warning.get() ?? ''),
            kit.closeButton({ size: 'sm', title: 'Dismiss warning', onClick: stream.clearWarning }),
          ),
      ),
      show(
        () => !compact && (stream.mode.get() === 'h264' || stream.mode.get() === 'http'),
        () =>
          span(
            {
              class:
                'pointer-events-none absolute top-2 right-2 rounded bg-neutral-900/85 px-1.5 py-1 text-xs font-medium text-neutral-400 tabular-nums',
            },
            () => (stream.mode.get() === 'h264' ? 'H.264' : 'HTTP'),
          ),
      ),
    )

  const view = div(
    { class: 'flex min-h-0 flex-1 flex-col' },
    dynamicChild(
      derive(() => Boolean(store.selectedSerial.get())),
      active =>
        active
          ? surfaceStage()
          : compact
            ? div({ class: 'flex flex-1 items-center justify-center text-xs text-neutral-500' }, 'No device')
            : emptyDeviceState(parts),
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
