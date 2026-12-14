import { pcs, pcsChange, wire, wireHello } from '@sand/devices-contract'
import { featureState, type FeatureState } from '@sand/features/contract'
import { unanswered } from '@sand/host-hub/contract'
import { modelButton, modelTargets } from '@sand/model-panel/contract'
import { pulse, sig, stored, wireValues } from '@sand/reactive'
import { toastsOf } from '@sand/toasts/contract'
import type { SandThemeMode } from '@sand/ui'
import { shell, type Subject } from '@sand/ui-shell/contract'
import { type Theme, theme } from '@sand/ui-theme/contract'
import type { ThreadUsage } from '@sand/usage/contract'
import { byOrder } from '@sand/util'
import { threadChange, threads, threadsChange } from '@sand/web-client/contract'
import { definePlugin } from 'drydock'
import {
  type Editor,
  editorOpen,
  editorsList,
  inspector,
  type InspectorEditor,
  type InspectorRow,
  type RunningCount,
  usageThread,
  usageThreadChange,
} from '../contract'
import { flushSync } from 'react-dom'
import { type InspectorParts, mountInspectorBody, mountInspectorHead, PcRow, ContextRow, EditorRow, UsageRow } from './inspector-view'

const modeOf = (found: Theme | undefined): SandThemeMode => (found?.mode === 'light' ? 'light' : 'dark')

const loopback = (host: string) => host === 'localhost' || host === '[::1]' || host.startsWith('127.')

export default definePlugin({
  name: 'inspector',
  description: "A small card at a chat's top right with rows for model, PC/folder, editor, context meter, thread usage, and plugin-contributed details",
  inject: { shell },
  apply(ctx) {
    const themeMode = sig<SandThemeMode>(modeOf(ctx.get(theme)))
    ctx.watch(theme, found => themeMode.set(modeOf(found)))

    const features = sig<FeatureState | undefined>(undefined)
    ctx.watch(featureState, found => features.set(found))
    const featureOn = (id: string, fallback = true): boolean => {
      const state = features.get()
      return state ? Boolean(state.on(id) ?? fallback) : fallback
    }

    const rows = sig<InspectorRow[]>([])
    const editors = sig<InspectorEditor[]>([])
    const counters = sig<RunningCount[]>([])
    const editingFor = sig<string | undefined>(undefined)

    const addRow = (row: InspectorRow) => {
      rows.update(all => [...all, row])
      return () => rows.update(all => all.filter(other => other !== row))
    }

    const shownRows = (subject: Subject) => rows.get().filter(row => row.shows(subject)).toSorted(byOrder)
    const editorFor = (subject: Subject | undefined) => (subject ? editors.get().find(editor => editor.shows(subject)) : undefined)
    const isEditing = (subject: Subject | undefined) => Boolean(subject && editingFor.get() === subject.session && editorFor(subject))
    const runningTotal = (subject: Subject | undefined) =>
      subject ? counters.get().reduce((sum, read) => sum + Math.max(0, read(subject)), 0) : 0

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
        render: subject => <PcRow nameOf={pcName} subject={subject} />,
      })
    })

    const onThisPc = typeof location !== 'undefined' && loopback(location.hostname)
    const homePc = pulse(ctx, [pcsChange], [pcs]).read(() => ctx.get(pcs)?.here().id ?? '')
    const localEditors = sig<Editor[]>([])
    const pickedEditor = stored('sand.editor', '')
    let askedDevice: string | undefined
    const notices = toastsOf(ctx)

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

      const usageOf = wireValues(ctx, foundWire, {
        key: ({ session }: Subject) => session,
        read: async ({ session, device }: Subject) => {
          try {
            return await foundWire.call(usageThread, { session }, device)
          } catch (error) {
            if (unanswered(error)) return undefined
            throw error
          }
        },
        change: usageThreadChange,
        changed: (usage): [string, ThreadUsage] => [usage.session, usage],
      })

      const stopUsageRow = addRow({
        id: 'usage',
        group: 'usage',
        order: 80,
        shows: subject => featureOn('usage') && (usageOf(subject)?.total.turns ?? 0) > 0,
        render: subject => <UsageRow usageOf={usageOf} subject={subject} />,
      })

      return () => {
        stopUsageRow()
        stopEditorRow()
        stopHello()
      }
    })

    const threadChanges = pulse(ctx, [threadsChange])
    ctx.on(threadChange, threadChanges.schedule)
    const contextOf = (subject: Subject) => {
      threadChanges.version.get()
      return ctx.get(threads)?.get(subject.session)?.context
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

    const sync = typeof ResizeObserver === 'undefined' ? flushSync : (fn: () => void) => fn()
    const parts: InspectorParts = {
      shell: ctx.shell,
      themeMode,
      shownRows,
      editorFor,
      isEditing,
      runningTotal,
      startEdit: session => sync(() => editingFor.set(session)),
      stopEdit: () => sync(() => editingFor.set(undefined)),
    }

    const mounted = new Set<() => void>()
    const trackMount = (dispose: () => void) => {
      const stop = () => {
        mounted.delete(stop)
        dispose()
      }
      mounted.add(stop)
    }
    ctx.effect(() => async () => {
      for (const stop of [...mounted]) sync(stop)
      mounted.clear()
      await new Promise<void>(resolve => setTimeout(resolve, 0))
    })

    ctx.effect(() =>
      ctx.shell.aside({
        id: 'inspector',
        kind: 'card',
        label: 'Details',
        icon: 'info',
        order: 10,
        head: route => mountInspectorHead(parts, route, trackMount),
        shows: route => {
          const subject = ctx.shell.subjectOf(route)
          return subject !== undefined && (shownRows(subject).length > 0 || editorFor(subject) !== undefined)
        },
        render: route => mountInspectorBody(parts, route, trackMount),
      }),
    )

    ctx.provide(inspector, {
      row: addRow,
      editor(editor) {
        editors.update(all => [...all, editor])
        return () => editors.update(all => all.filter(other => other !== editor))
      },
      runningCount(source) {
        counters.update(all => [...all, source])
        return () => counters.update(all => all.filter(other => other !== source))
      },
    })
  },
})
