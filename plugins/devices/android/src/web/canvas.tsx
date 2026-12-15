import { videoStream, actionButton, compactEmpty, emptyState, infoCard, overlayBox, streamStage, textField } from '@sand/device-screen/web'
import { useSignal } from '@sand/reactive'
import { Fragment, useRef } from 'react'
import type { UiNode } from '../contract'
import { screenInput } from '@sand/device-screen/input'
import { keyToControlAction } from './input'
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
  const { surface, boxOf, drawFrame, setImageUrl } = videoStream('Android device screen', () => stream.mode.get() === 'http')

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
  const overlay = compact ? null : <Overlay />
  const stage = streamStage({
    ariaLabel: 'Interactive Android device screen',
    compact,
    ...stream.stageStatus(() => store.selectedSerial.get()),
    surface,
    overlay,
    ...screenInput(boxOf, stream, keyToControlAction, (action, point) => {
      if (stream.mode.get() !== 'h264') return false
      void stream.sendControl({ type: 'touch', action, ...point })
      return true
    }),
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
