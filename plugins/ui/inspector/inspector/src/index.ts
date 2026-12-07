import { panel } from '@sand/panel/contract'
import { kit } from '@sand/ui-kit/contract'
import type { Subject } from '@sand/ui-shell/contract'
import { byOrder } from '@sand/util'
import { derive, div, dynamicChild, list, sig } from '@vaakx-dev/vrui'
import { definePlugin } from 'drydock'
import { inspector, type InspectorRow } from './contract'

export default definePlugin({
  name: 'inspector',
  description: "The Details panel's Info tab: rows about where and how a thread or agent runs",
  inject: { kit, panel },
  apply(ctx) {
    const rows = sig<InspectorRow[]>([])
    const shownRows = (subject: Subject) => rows.get().filter(row => row.shows(subject)).toSorted(byOrder)

    const groupsOf = (subject: () => Subject) =>
      derive(() => {
        const shown = shownRows(subject())
        return [...new Set(shown.map(row => row.group))].map(group => ({ group, rows: shown.filter(row => row.group === group) }))
      })

    const rowsView = (subject: () => Subject) =>
      list(
        groupsOf(subject),
        entry => entry.group,
        (entry, index) =>
          div(
            { class: 'flex min-w-0 flex-col' },
            dynamicChild(index, at => (at > 0 ? ctx.kit.cardRule() : null)),
            list(
              derive(() => entry.get().rows),
              row => row.id,
              row => row.get().render(subject),
              div({ class: 'flex min-w-0 flex-col' }),
            ),
          ),
        div({ class: 'flex min-w-0 flex-col' }),
      )

    ctx.effect(() =>
      ctx.panel.tab({
        id: 'info',
        label: 'Info',
        icon: 'info',
        order: 0,
        shows: subject => shownRows(subject).length > 0,
        render: subject => div({ class: 'flex min-w-0 flex-col p-2' }, rowsView(subject)),
      }),
    )

    ctx.provide(inspector, {
      row(row) {
        rows.update(all => [...all, row])
        return () => rows.update(all => all.filter(other => other !== row))
      },
    })
  },
})
