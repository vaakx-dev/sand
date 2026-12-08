import { kit } from '@sand/ui-kit/contract'
import { shell, type Route, type Subject } from '@sand/ui-shell/contract'
import { byOrder } from '@sand/util'
import { derive, div, dynamicChild, list, show, sig, span } from '@vaakx-dev/vrui'
import { definePlugin } from 'drydock'
import { inspector, type InspectorEditor, type InspectorRow, type RunningCount } from './contract'

const GROUP_TITLES: Record<string, string> = {
  place: 'Session',
}

const keyOf = (subject: Subject | undefined) => (subject ? [subject.session, subject.device, subject.cwd ?? ''].join('|') : '')

export default definePlugin({
  name: 'inspector',
  description: "A small card at a chat's top right with rows about where and how its thread runs",
  inject: { kit, shell },
  apply(ctx) {
    const rows = sig<InspectorRow[]>([])
    const editors = sig<InspectorEditor[]>([])
    const counters = sig<RunningCount[]>([])
    const editingFor = sig<string | undefined>(undefined)

    const shownRows = (subject: Subject) => rows.get().filter(row => row.shows(subject)).toSorted(byOrder)
    const editorFor = (subject: Subject | undefined) => (subject ? editors.get().find(editor => editor.shows(subject)) : undefined)
    const isEditing = (subject: Subject | undefined) => Boolean(subject && editingFor.get() === subject.session && editorFor(subject))
    const runningTotal = (subject: Subject | undefined) =>
      subject ? counters.get().reduce((sum, read) => sum + Math.max(0, read(subject)), 0) : 0

    const groupsOf = (subject: () => Subject) =>
      derive(() => {
        const shown = shownRows(subject())
        return [...new Set(shown.map(row => row.group))].map(group => ({ group, rows: shown.filter(row => row.group === group) }))
      })

    const rowsView = (subject: () => Subject) =>
      list(
        groupsOf(subject),
        entry => entry.group,
        (entry, index) => {
          const title = GROUP_TITLES[entry.get().group]
          return div(
            { class: 'flex min-w-0 flex-col' },
            dynamicChild(index, at => (at > 0 ? ctx.kit.cardRule() : null)),
            title ? ctx.kit.cardCaption(title) : null,
            list(
              derive(() => entry.get().rows),
              row => row.id,
              row => row.get().render(subject),
              div({ class: 'flex min-w-0 flex-col gap-1' }),
            ),
          )
        },
        div({ class: 'flex min-w-0 flex-col' }),
      )

    const head = (route: () => Route) => {
      const subjectNow = () => ctx.shell.subjectOf(route())
      const editing = derive(() => isEditing(subjectNow()))
      const running = derive(() => runningTotal(subjectNow()))
      const canEdit = derive(() => Boolean(editorFor(subjectNow())))

      const detailsHead = () =>
        div(
          { class: 'flex min-w-0 flex-1 items-center gap-2' },
          ctx.kit.sheetTitle('Details'),
          show(
            () => running.get() > 0,
            () =>
              span(
                { class: 'ui-pill ui-metric inline-flex shrink-0 items-center gap-1.5 bg-neutral-800 px-1.5 py-1 text-xs leading-none font-medium text-neutral-200' },
                span({ class: 'ui-status-dot bg-neutral-100' }),
                () => `${running.get()} running`,
              ),
          ),
          span({ class: 'flex-1' }),
          show(canEdit, () =>
            ctx.kit.secondaryAction(
              {
                size: 'sm',
                'aria-label': 'Edit',
                onClick: () => {
                  const current = subjectNow()
                  if (current) editingFor.set(current.session)
                },
              },
              ctx.kit.icon('pencil', 'xs'),
              'Edit',
            ),
          ),
        )

      const editHead = () =>
        div(
          { class: 'flex min-w-0 flex-1 items-center gap-1' },
          ctx.kit.backButton({ title: 'Back to Details', onClick: () => editingFor.set(undefined) }),
          ctx.kit.sheetTitle('Edit'),
        )

      return dynamicChild(editing, open => (open ? editHead() : detailsHead()))
    }

    const card = (route: () => Route) => {
      const subjectNow = () => ctx.shell.subjectOf(route())
      const modeKey = derive(() => {
        const subject = subjectNow()
        const key = keyOf(subject)
        if (!key) return ''
        return `${key}|${isEditing(subject) ? 'edit' : 'details'}`
      })
      return dynamicChild(modeKey, key => {
        const first = key ? subjectNow() : undefined
        if (!first) return null
        const subject = () => subjectNow() ?? first
        if (isEditing(first)) {
          const activeEditor = editorFor(first)
          if (activeEditor) return activeEditor.render(subject, () => editingFor.set(undefined))
        }
        return rowsView(subject)
      })
    }

    ctx.effect(() =>
      ctx.shell.aside({
        id: 'inspector',
        kind: 'card',
        label: 'Details',
        icon: 'info',
        order: 10,
        head,
        shows: route => {
          const subject = ctx.shell.subjectOf(route)
          return subject !== undefined && (shownRows(subject).length > 0 || editorFor(subject) !== undefined)
        },
        render: route => div({ class: 'scrollbars-thin flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain' }, card(route)),
      }),
    )

    ctx.provide(inspector, {
      row(row) {
        rows.update(all => [...all, row])
        return () => rows.update(all => all.filter(other => other !== row))
      },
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
