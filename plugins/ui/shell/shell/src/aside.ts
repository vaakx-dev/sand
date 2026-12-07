import { derive, div, dynamicChild, list, span, type Derive } from '@vaakx-dev/vrui'
import { bar } from './bar'
import type { Aside, SubjectProjects } from './contract'
import { PANEL_WIDTH } from './layout'
import type { AsideToggle, Model } from './model'

export const asideToggles = (model: Model, asides: Derive<AsideToggle[]>) => {
  const { icon, iconButton } = model.kit
  return list(
    asides,
    spec => spec.id,
    spec => {
      const shown = () => model.asideShown(spec.get())
      return iconButton(
        {
          title: () => spec.get().label,
          'aria-label': () => spec.get().label,
          active: shown,
          'aria-expanded': () => String(shown()),
          onClick: () => model.showAside(spec.get().id, !shown()),
        },
        icon(spec.get().icon),
      )
    },
    div({ class: 'flex shrink-0 items-center gap-1' }),
  )
}

const beside = (model: Model) => () => model.current.get()

const projectsOf = (model: Model) => model.subjectOf(model.current.get())?.projects

const projectsKey = (model: Model) => {
  const projects = projectsOf(model)
  return projects ? JSON.stringify([projects.list, projects.picked]) : ''
}

const projectPicker = ({ kit }: Model, { list, picked, pick }: SubjectProjects) => {
  const { cardItem, choiceItem, dropdown, projectIcon } = kit
  const position = list.findIndex(project => project.id === picked.id) + 1
  return dropdown({
    width: '100%',
    trigger: press =>
      cardItem(
        { ...press, 'aria-label': 'Project', lead: projectIcon(picked.name, picked.icon), end: `${position} of ${list.length}`, menu: true },
        picked.name,
      ),
    items: close =>
      list.map(project =>
        choiceItem(
          {
            selected: project.id === picked.id,
            onClick: () => {
              close()
              pick(project.id)
            },
          },
          projectIcon(project.name, project.icon),
          span({ class: 'flex-1 truncate' }, project.name),
        ),
      ),
  })
}

const projectRow = (model: Model) =>
  dynamicChild(
    derive(() => projectsKey(model)),
    key => {
      const projects = key ? projectsOf(model) : undefined
      return projects ? div({ class: 'flex shrink-0 flex-col px-1.5 pb-1' }, projectPicker(model, projects)) : null
    },
  )

const asideHead = (model: Model, spec: Aside) => [
  bar(
    'border-b border-neutral-800 pl-4',
    div({ class: 'flex min-w-0 flex-1 items-center gap-2' }, spec.head ? spec.head(beside(model)) : model.kit.sheetTitle(spec.label)),
    model.kit.closeButton({ title: `Close ${spec.label}`, onClick: () => model.showAside(spec.id, false) }),
  ),
  projectRow(model),
]

const docked = (model: Model, open: Model['openPanel'], look: { class: string; style?: Record<string, string> }) =>
  dynamicChild(open, spec =>
    spec
      ? div(
          { 'aria-label': spec.label, 'data-part': 'aside', class: ['flex min-h-0 min-w-0 shrink-0 flex-col bg-neutral-950', look.class], style: look.style ?? null },
          asideHead(model, spec),
          spec.render(beside(model)),
        )
      : null,
  )

export const asidePanel = (model: Model) => docked(model, model.openPanel, { class: '', style: { width: `${PANEL_WIDTH}px` } })

export const asideDrawer = (model: Model) => docked(model, model.openDrawer, { class: 'h-64' })

export const asideScreen = (model: Model, spec: Aside) =>
  div(
    { 'aria-label': spec.label, 'data-part': 'aside', class: 'flex min-h-0 min-w-0 flex-1 flex-col bg-neutral-950' },
    asideHead(model, spec),
    div({ class: 'flex min-h-0 flex-1 flex-col px-2 pb-4' }, spec.render(beside(model))),
  )
