import { androidApp, saveFile, type wire } from '@sand/devices-contract'
import { type Addon, addonsInstall, featuresList, featuresSet } from '@sand/features/contract'
import { Button, EmptyState, useSandTheme } from '@sand/ui'
import { errorMessage } from '@sand/util'
import type { Context } from 'drydock'
import { useEffect, useState } from 'react'
import { extensionOf, type FormatAddon, formatAddons, type OpenFile } from '../contract'

export type OfferCtx = Context<{ wire: typeof wire }>

type Step = { kind: 'idle' } | { kind: 'working' } | { kind: 'failed'; error: string }

const DOWNLOAD = { timeout: 10 * 60_000 }

const addonFor = (file: OpenFile) => Object.entries(formatAddons).find(([, addon]) => addon.extensions.includes(extensionOf(file.name)))

const verb = (addon: Addon | undefined) => (addon?.status === 'available' ? 'Get' : 'Turn on')

const saveAs = async (ctx: OfferCtx, file: OpenFile) => saveFile(ctx.get(androidApp), file.name, await file.blob())

function OfferCard({ ctx, file, entry }: { ctx: OfferCtx; file: OpenFile; entry: [string, FormatAddon] }) {
  const { tokens } = useSandTheme()
  const [id, format] = entry
  const [step, setStep] = useState<Step>({ kind: 'idle' })
  const [addon, setAddon] = useState<Addon | undefined>(undefined)

  useEffect(() => {
    let active = true
    void ctx.wire.call(featuresList, {}).then(
      choice => {
        if (active) setAddon(choice.addons.find(found => found.id === id))
      },
      () => undefined,
    )
    return () => {
      active = false
    }
  }, [ctx.wire, id])

  const install = async () => {
    setStep({ kind: 'working' })
    const work =
      addon?.status === 'available'
        ? ctx.wire.call(addonsInstall, { ids: [id] }, undefined, DOWNLOAD)
        : ctx.wire.call(featuresSet, { changes: { [id]: true } })
    await work.then(
      () => setStep({ kind: 'idle' }),
      (error: unknown) => setStep({ kind: 'failed', error: errorMessage(error) }),
    )
  }

  return (
    <EmptyState
      title={`${format.files} need the ${format.label} add-on`}
      description={`Turn it on to read ${file.name} here.`}
      action={
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 8 }}>
            <Button size="sm" variant="primary" loading={step.kind === 'working'} onClick={() => void install()}>
              {verb(addon)} {format.label}
            </Button>
            <Button size="sm" variant="default" onClick={() => void saveAs(ctx, file)}>
              Download
            </Button>
          </div>
          {step.kind === 'failed' ? <div style={{ fontSize: 12, color: tokens.danger }}>{step.error}</div> : null}
        </div>
      }
    />
  )
}

export function UnshownFile({ ctx, file }: { ctx: OfferCtx; file: OpenFile }) {
  const addon = addonFor(file)
  if (addon) return <OfferCard ctx={ctx} file={file} entry={addon} />
  return (
    <EmptyState
      title="sand can't show this file"
      description={`${file.name} isn't a kind of file the viewer reads.`}
      action={
        <Button size="sm" variant="default" onClick={() => void saveAs(ctx, file)}>
          Download
        </Button>
      }
    />
  )
}
