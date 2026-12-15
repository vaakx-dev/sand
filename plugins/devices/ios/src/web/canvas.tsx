import { imageStream, actionButton, compactEmpty, emptyState, infoCard, overlayBox, streamStage } from '@sand/device-screen/web'
import { useSignal } from '@sand/reactive'
import { Fragment } from 'react'
import type { IosEnv, IosUiNode } from '../contract'
import { screenInput } from '@sand/device-screen/input'
import { keyToControlAction } from './input'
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
  const { surface, boxOf, setImageUrl } = imageStream('iOS Simulator screen')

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
  const overlay = compact ? null : <Overlay />
  const stage = streamStage({
    ariaLabel: 'iOS Simulator live screen',
    compact,
    ...stream.stageStatus(() => store.selectedUdid.get()),
    surface,
    overlay,
    ...screenInput(boxOf, stream, keyToControlAction),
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
