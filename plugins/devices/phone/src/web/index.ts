import { pcMarks } from '@sand/devices-contract'
import { featureState } from '@sand/features/contract'
import { owned } from '@sand/reactive'
import { toastsOf } from '@sand/toasts/contract'
import { lazySheetSlot, type SheetSpec } from '@sand/ui-shell/contract'
import { derive, sig } from '@sand/reactive'
import { definePlugin } from 'drydock'
import { reportJoins } from './add/joining'
import { anywherePrompt } from './anywhere/prompt'
import { approvals } from './approve/watch'
import { composerParts } from './composer'
import { createData } from './data'
import { inject } from './inject'
import { joinOffer } from './join-offer/watch'
import { devicesSettings } from './page'
import { qrCodes } from './shared/qr'
import { createMarks } from './status/marks'
import type { AddStep, Openers, Ui } from './ui'
import { unpairedPage } from './unpaired/page'

type Sheets = typeof import('./sheets')

const loadSheets = () => import('./sheets')

const loadDiagnosis = () => import('./diagnosis/sheet')

export default definePlugin({
  name: 'devices-ui',
  description:
    'Everything you see about your devices: the Devices settings page, PC details with route order, why a PC can’t connect, the Add sheet, Allow prompts, the unpaired page, the composer’s PC banner and picker, and status dots other plugins can use',
  inject,
  apply(ctx) {
    owned(ctx, () => {
      const data = createData(ctx)
      const toasts = toastsOf(ctx)
      const sheet = lazySheetSlot(ctx, loadSheets)
      const details = lazySheetSlot(ctx, () => import('./details/sheet'))
      const why = lazySheetSlot(ctx, loadDiagnosis)
      const adding = sig(false)
      const phone = derive(() => {
        const state = data.paired.get()
        return state.phase === 'paired' && state.device.kind === 'phone'
      })

      const closeSheet = () => {
        adding.set(false)
        sheet.close()
      }
      const showSheet = (view: (sheets: Sheets) => SheetSpec, isAdd = false) => {
        sheet.open(sheets => {
          adding.set(isAdd)
          return view(sheets)
        })
      }
      const open: Openers = {
        details: pc => {
          void data.home.refresh()
          details.open(({ detailsSheet }) => detailsSheet(ui, pc, details.close))
        },
        why: pc => {
          void data.home.refresh()
          why.open(({ diagnosisSheet }) => diagnosisSheet(ui, pc, why.close))
        },
        add: (step: AddStep = 'list') => {
          void data.home.refresh()
          showSheet(({ addSheet }) => addSheet(ui, step, closeSheet), true)
        },
        agent: () => showSheet(({ agentSheet }) => agentSheet(ui, closeSheet)),
        command: install => showSheet(({ commandSheet }) => commandSheet(ui, install, closeSheet)),
        prefetch: { sheet: sheet.prefetch, details: details.prefetch, why: why.prefetch },
      }
      const ui: Ui = {
        ctx,
        data,
        toasts,
        open,
        qr: qrCodes(ctx),
        device: () => (phone.get() ? 'This phone' : 'This browser'),
        several: () => ctx.get(featureState)?.on('pcs') === true,
      }

      ctx.provide(pcMarks, createMarks(ui))
      devicesSettings(ui)
      approvals(ui, () => adding.get())
      reportJoins(ui, () => adding.get())
      unpairedPage(ui)
      composerParts(ui)
      anywherePrompt(ui)
      joinOffer(ui)
    })
  },
})
