import { contextChange } from '@sand/compaction/contract'
import { kit } from '@sand/ui-kit/contract'
import { pcs, pcsChange, wire, wireHello } from '@sand/devices-contract'
import { featureState, type FeatureState } from '@sand/features/contract'
import { unanswered } from '@sand/host-hub/contract'
import { modelButton, modelTargets } from '@sand/model-panel/contract'
import { hasScope, pulse, registerInScope, sig, stored } from '@sand/reactive'
import { toastsOf } from '@sand/toasts/contract'
import { shell, type Subject } from '@sand/ui-shell/contract'
import type { ThreadUsage } from '@sand/usage/contract'
import { byOrder } from '@sand/util'
import { threadChange, threads } from '@sand/web-client/contract'
import { definePlugin } from 'drydock'
import {
  type Editor,
  editorOpen,
  editorsList,
  inspector,
  type InspectorEditor,
  type InspectorRow,
  type ActivitySummary,
  usageThread,
  usageThreadChange,
  usageThreadLeave,
} from '../contract'
import { type InspectorParts, InspectorBody, InspectorHead, PcRow, ContextRow, EditorRow, UsageRow } from './inspector-view'


const loopback = (host: string) => host === 'localhost' || host === '[::1]' || host.startsWith('127.')

export default definePlugin({
  name: 'inspector',
  description: "A small card at a chat's top right with rows for model, PC/folder, editor, context meter, thread usage, and plugin-contributed details",
  inject: { shell, kit },
  apply(ctx) {

    const features = sig<FeatureState | undefined>(undefined)
    ctx.watch(featureState, found => features.set(found))
    const featureOn = (id: string, fallback = true): boolean => {
      const state = features.get()
      return state ? Boolean(state.on(id) ?? fallback) : fallback
    }

    const rows = sig<InspectorRow[]>([])
    const editors = sig<InspectorEditor[]>([])
    const summaries = sig<ActivitySummary[]>([])
    const editingFor = sig<string | undefined>(undefined)

    const addRow = (row: InspectorRow) => {
      rows.update(all => [...all, row])
      return () => rows.update(all => all.filter(other => other !== row))
    }

    const shownRows = (subject: Subject) => rows.get().filter(row => row.shows(subject)).toSorted(byOrder)
    const editorFor = (subject: Subject | undefined) => (subject ? editors.get().find(editor => editor.shows(subject)) : undefined)
    const isEditing = (subject: Subject | undefined) => Boolean(subject && editingFor.get() === subject.session && editorFor(subject))
    const activitySummary = (subject: Subject | undefined) =>
      subject ? summaries.get().map(read => read(subject)).filter(Boolean).join(' · ') : ''

    ctx.watch(modelButton, foundButton => {
      if (!foundButton) return
      const stopReveal = foundButton.reveal(() => ctx.shell.showAside('inspector', true))
      const stopRow = addRow({
        id: 'model',
        group: 'place',
        order: 5,
        shows: subject => ctx.get(modelTargets)?.of(subject) !== undefined,
        render: subject => {
          const target = () => ctx.get(modelTargets)?.of(subject())
          return foundButton.view({
            settings: () => target()?.settings() ?? {},
            choose: patch => target()?.choose(patch),
            running: () => target()?.running?.() ?? false,
          })
        },
      })
      return () => {
        stopRow()
        stopReveal()
      }
    })

    const notices = toastsOf(ctx)
    const copyFolder = async (path: string) => {
      const copied = await ctx.kit.copyText(path)
      notices.show(copied ? { tone: 'success', title: 'Path copied' } : { tone: 'danger', title: 'Couldn’t copy path' })
    }
    ctx.watch(pcs, foundPcs => {
      if (!foundPcs) return
      const pcChanges = pulse(ctx, [pcsChange])
      const pcName = (device: string) => {
        pcChanges.version.get()
        return foundPcs.name(device)
      }
      return addRow({
        id: 'pc',
        group: 'place',
        order: 10,
        shows: () => true,
        render: subject => <PcRow copy={copyFolder} nameOf={pcName} subject={subject} />,
      })
    })

    const onThisPc = typeof location !== 'undefined' && loopback(location.hostname)
    const homePc = pulse(ctx, [pcsChange], [pcs]).read(() => ctx.get(pcs)?.here().id ?? '')
    const localEditors = sig<Editor[]>([])
    const pickedEditor = stored('sand.editor', '')
    let askedDevice: string | undefined
    const watchUsage = sig<ReturnType<InspectorParts['usageWatcher']>>(undefined)

    ctx.watch(wire, foundWire => {
      if (!foundWire) return
      const loadEditors = (device: string) => {
        askedDevice = device
        foundWire.call(editorsList, {}, device).then(
          found => localEditors.set(found),
          () => {},
        )
      }
      const currentEditor = () => localEditors.get().find(editor => editor.id === pickedEditor.get()) ?? localEditors.get()[0]
      const openEditor = ({ device, cwd = '' }: Subject, editor: Editor) => {
        pickedEditor.set(editor.id)
        foundWire.call(editorOpen, { cwd, editor: editor.id }, device).catch(error => notices.error(`Couldn't open the folder in ${editor.label}`, error))
      }

      const stopHello = ctx.on(wireHello, () => {
        if (askedDevice !== undefined) loadEditors(askedDevice)
      })

      const stopEditorRow = addRow({
        id: 'editor',
        group: 'place',
        order: 20,
        shows: subject => {
          if (!onThisPc || !subject.cwd || subject.device !== homePc.get()) return false
          if (askedDevice === undefined) loadEditors(subject.device)
          return localEditors.get().length > 0
        },
        render: subject => (
          <EditorRow
            editors={() => localEditors.get()}
            current={currentEditor}
            onOpen={openEditor}
            subject={subject}
          />
        ),
      })

      const usage = sig<ThreadUsage | undefined>(undefined)
      const usageOf = ({ session }: Subject) => usage.get()?.session === session ? usage.get() : undefined
      watchUsage.set((session, device) => {
        const watch = crypto.randomUUID()
        let active = true
        let revision = 0
        const report = (error: unknown) => {
          if (active && !unanswered(error)) ctx.report(error)
        }
        const load = () => {
          const asked = ++revision
          void foundWire.call(usageThread, { session, watch }, device).then(value => {
            if (active && revision === asked) usage.set(value)
          }, report)
        }
        const stopChange = foundWire.on(usageThreadChange, value => {
          if (value.session !== session) return
          revision++
          usage.set(value)
        })
        const stopReload = ctx.on(wireHello, load)
        if (foundWire.ready()) load()
        return () => {
          active = false
          stopChange()
          stopReload()
          if (usage.get()?.session === session) usage.set(undefined)
          if (foundWire.ready()) void foundWire.call(usageThreadLeave, { session, watch }, device).catch(report)
        }
      })

      const stopUsageRow = addRow({
        id: 'usage',
        group: 'usage',
        order: 80,
        shows: subject => featureOn('usage') && (usageOf(subject)?.total.turns ?? 0) > 0,
        render: subject => <UsageRow usageOf={usageOf} subject={subject} />,
      })

      return () => {
        watchUsage.set(undefined)
        stopUsageRow()
        stopEditorRow()
        stopHello()
      }
    })

    const contextOf = ({ session }: Subject) => {
      const read = () => ctx.get(threads)?.get(session)?.context
      const usage = read()
      const link = ctx.get(wire)
      if (!link || !hasScope()) return usage
      const context = sig(usage)
      registerInScope(link.on(contextChange, ([id, value]) => {
        if (id === session) context.set(value)
      }, { from: 'all' }))
      if (!usage) registerInScope(ctx.on(threadChange, id => {
        if (id === session) context.set(read())
      }))
      return context.get()
    }

    ctx.effect(() =>
      addRow({
        id: 'context',
        group: 'context',
        order: 70,
        shows: subject => (contextOf(subject)?.used ?? 0) > 0,
        render: subject => <ContextRow usageOf={contextOf} subject={subject} />,
      }),
    )

    const parts: InspectorParts = {
      shell: ctx.shell,
      shownRows,
      usageWatcher: () => featureOn('usage') ? watchUsage.get() : undefined,
      editorFor,
      isEditing,
      activitySummary,
      startEdit: session => editingFor.set(session),
      stopEdit: () => editingFor.set(undefined),
    }


    ctx.effect(() =>
      ctx.shell.aside({
        id: 'inspector',
        kind: 'card',
        label: 'Details',
        icon: 'info',
        order: 10,
        head: route => <InspectorHead parts={parts} route={route} />,
        shows: route => ctx.shell.subjectOf(route) !== undefined,
        render: route => <InspectorBody parts={parts} route={route} />,
      }),
    )

    ctx.provide(inspector, {
      row: addRow,
      editor(editor) {
        editors.update(all => [...all, editor])
        return () => editors.update(all => all.filter(other => other !== editor))
      },
      activitySummary(source) {
        summaries.update(all => [...all, source])
        return () => summaries.update(all => all.filter(other => other !== source))
      },
    })
  },
})
