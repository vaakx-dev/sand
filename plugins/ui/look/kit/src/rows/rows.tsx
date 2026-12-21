import { RowContent, Section, SettingsRow } from '@sand/ui'
import { read } from '@sand/reactive'
import { plainButton, rowButton } from '../buttons/button'
import { metaLine, rowName, rowTitle, text } from '../heads/text'
import { icon } from '../icons/lucide'
import { withProps, classes, content, live, type Child, type Props, type Value } from '../live'
import { checkMark, chevron } from '../marks/marks'
import { choiceCheck } from '../menus/menu-item'
import { banner } from '../states/states'
import { placeLook, type Surface } from '../surface'

interface Reset {
  changed(): boolean
  run(): void
}

const resetButton = (reset?: Reset) =>
  reset &&
  live(
    () =>
      reset.changed() &&
      plainButton(
        {
          title: 'Reset to default',
          'aria-label': 'Reset to default',
          onClick: reset.run,
          class: 'ui-pill ui-touch-target inline-flex h-5 w-5 shrink-0 items-center justify-center text-neutral-500 hover:text-neutral-100',
        },
        icon('retry', 'xs'),
      ),
  )

type PageSection = Omit<Props<HTMLElement>, 'title'> & { title?: Child; note?: Child; action?: Child; reset?: Reset }

export const pageSection = ({ title, note, action, reset, ...props }: PageSection, ...rows: Child[]) =>
  withProps(props, '', attrs => (
    <Section divided title={content(title)} meta={content(note)} action={content(action)} reset={resetButton(reset)} {...attrs}>
      {content(rows)}
    </Section>
  ))

type Setting = Omit<Props<HTMLDivElement>, 'title'> & { title: Child; detail?: Child; lead?: Child; reset?: Reset; onOpen?: () => void; expanded?: Value<boolean> }

const opens = () => <span className="inline-flex shrink-0 text-neutral-500">{icon('right', 'sm')}</span>

const toggleInRow = (event: MouseEvent) => {
  if (!(event.currentTarget instanceof HTMLElement) || !(event.target instanceof Element)) return
  if (event.target.closest('button,a,input,select,textarea,[role=button],[role=switch]')) return
  const switches = event.currentTarget.querySelectorAll<HTMLButtonElement>('button[role=switch]')
  if (switches.length === 1) switches[0]!.click()
}

export const settingsRow = ({ title, detail, lead, reset, onOpen, expanded, ...props }: Setting, ...controls: Child[]) => {
  const toggle = !onOpen && !props.onClick && controls.length > 0
  if (onOpen && reset) controls.unshift(resetButton(reset))
  return withProps({ ...props, onClick: toggle ? toggleInRow : props.onClick }, toggle && 'ui-toggle-row', attrs => (
    <SettingsRow
      wrap
      {...attrs}
      leading={content(lead)}
      label={content(title)}
      description={content(detail)}
      reset={!onOpen && resetButton(reset)}
      openLabel={onOpen && (label => rowButton(
        { 'aria-expanded': expanded, class: 'ui-row -mx-2 -my-1.5 flex-1 gap-3 px-2 py-1.5 transition-colors hover:bg-neutral-800/60', onClick: onOpen }, label,
        expanded === undefined ? opens() : chevron(() => read(expanded)),
      ))}
      control={controls.some(item => item != null) && content(controls)}
    />
  ))
}

export const sectionRow = (props: Props<HTMLDivElement>, ...children: Child[]) =>
  withProps(props, ['flex items-start gap-3 px-3 py-2'], attrs => <div {...attrs}>{content(children)}</div>)
export const expandRow = (props: Props<HTMLDivElement>, ...children: Child[]) =>
  withProps(props, ['flex flex-col'], attrs => <div {...attrs}>{content(children)}</div>)
export const rowDetail = text('div', 'flex min-w-0 flex-col gap-2 px-3 pb-2')
export const rowWarning = (title: Child, ...actions: Child[]) => rowDetail(banner({ tone: 'warning', title, actions }))

type ListRowProps = Omit<Props<HTMLButtonElement>, 'title'> & {
  title: Child
  overline?: Child
  meta?: Child
  lead?: Child
  trail?: Child
  opens?: boolean
  actions?: Child
  current?: Value<boolean>
  selected?: Value<boolean>
  expanded?: Value<boolean>
  tone?: 'danger'
  touch?: boolean
  large?: boolean
  surface?: Surface
}
export const listRow = ({
  title,
  overline,
  meta,
  lead,
  trail,
  opens: more,
  actions,
  current,
  selected,
  expanded,
  tone,
  touch,
  large,
  surface = 'page',
  class: extra,
  ...props
}: ListRowProps) => {
  const row = rowButton(
    {
      'aria-current': current,
      'aria-expanded': expanded,
      ...props,
      class: [
        'group ui-row gap-3 py-1 text-sm transition-colors',
        surface === 'group' ? 'px-3 py-1.5' : 'min-h-8 px-2',
        touch !== false && 'touch:min-h-12',
        actions !== undefined && 'flex-1',
        placeLook(false, surface, 'text-neutral-100', false),
        tone === 'danger' && 'text-danger-400',
        extra,
      ],
    },
    <RowContent
      leading={lead && <span className="inline-flex shrink-0 text-neutral-400">{content(lead)}</span>}
      overline={overline && metaLine(overline)}
      title={tone === 'danger' ? (
        <span className="truncate font-medium">{content(title)}</span>
      ) : large ? (
        <span className="truncate text-base font-medium">{content(title)}</span>
      ) : surface === 'group' ? rowName(title) : rowTitle(title)}
      subtitle={meta && metaLine(meta)}
      trailing={trail && <span className="flex shrink-0 items-center gap-2 text-xs text-neutral-500">{content(trail)}</span>}
    />,
    selected !== undefined && choiceCheck(selected),
    more && opens(),
  )
  if (actions === undefined && surface !== 'group') return row
  return (
    <div className={classes('flex min-w-0 items-center gap-1', surface === 'group' && actions !== undefined && 'pr-1')}>
      {row}
      {actions !== undefined && <span className="flex shrink-0 items-center gap-1">{content(actions)}</span>}
    </div>
  )
}

type Check = Pick<ListRowProps, 'title' | 'meta' | 'trail' | 'surface' | 'touch'> & {
  checked: Value<boolean>
  onToggle(): void
  disabled?: Value<boolean>
}
export const checkRow = ({ checked, onToggle, ...props }: Check) =>
  listRow({ ...props, role: 'checkbox', 'aria-checked': checked, lead: checkMark(() => read(checked)), onClick: onToggle })
