import { useComputed } from '@sand/reactive'
import { Icon, type LucideIconNode, useSandTheme } from '@sand/ui'
import type { Kit } from '@sand/ui-kit/contract'
import type { Route, Shell, Subject } from '@sand/ui-shell/contract'
import { BookOpen, Brain, FileDiff, ListChecks, Monitor, Smartphone, Users } from 'lucide'
import type { PanelTab } from './contract'

export interface PanelParts {
  kit: Kit
  shell: Shell
  shownTabs(subject: Subject): PanelTab[]
  activeOf(subject: Subject): PanelTab | undefined
  pick(tabId: string): void
}

const ICON_MAP: Record<string, LucideIconNode> = {
  'list-checks': ListChecks,
  'file-diff': FileDiff,
  users: Users,
  brain: Brain,
  book: BookOpen,
  smartphone: Smartphone,
  phone: Smartphone,
  monitor: Monitor,
  screen: Monitor,
}

function TabIcon({ kit, name }: { kit: Kit; name: string }) {
  const lucideNode = ICON_MAP[name]
  if (lucideNode) return <Icon node={lucideNode} size={16} />
  return kit.icon(name)
}

const subjectKey = (subject: Subject | undefined) => (subject ? [subject.session, subject.device, subject.cwd ?? ''].join('|') : '')

export function PanelHead({ parts, route }: { parts: PanelParts; route: () => Route }) {
  const { tokens } = useSandTheme()
  const subject = useComputed(() => parts.shell.subjectOf(route()))
  const phone = useComputed(() => parts.shell.state() === 'phone')
  const shown = useComputed(() => {
    const s = parts.shell.subjectOf(route())
    return s ? parts.shownTabs(s) : []
  })
  const active = useComputed(() => {
    const s = parts.shell.subjectOf(route())
    return s ? parts.activeOf(s) : undefined
  })

  if (!subject) return null

  const stableSubject = () => parts.shell.subjectOf(route()) ?? subject
  const custom = active?.head?.(stableSubject)
  if (custom !== undefined && custom !== null) {
    return <div style={{ display: 'flex', minWidth: 0, flex: 1, alignItems: 'center' }}>{custom}</div>
  }

  if (shown.length === 1) {
    return (
      <span
        style={{
          fontSize: 13,
          fontWeight: 600,
          color: tokens.color,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {shown[0]?.label ?? ''}
      </span>
    )
  }

  return (
    <div
      role="tablist"
      aria-label="Panel tabs"
      style={{
        display: 'flex',
        minWidth: 0,
        flex: 1,
        alignItems: 'center',
        gap: 4,
        overflowX: 'auto',
        scrollbarWidth: 'none',
      }}
    >
      {shown.map(tab => {
        const isActive = active?.id === tab.id
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            className="rounded-md"
            title={tab.label}
            aria-label={tab.label}
            aria-selected={isActive}
            onClick={() => parts.pick(tab.id)}
            style={{
              display: 'inline-flex',
              flexShrink: 0,
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              height: phone ? 40 : 32,
              width: phone ? undefined : 32,
              padding: phone ? '0 12px' : 0,
              border: 'none',
              backgroundColor: isActive ? tokens.backgroundHover : 'transparent',
              color: isActive ? tokens.color : tokens.colorMuted,
              fontSize: 13,
              fontWeight: isActive ? 600 : 500,
              fontFamily: 'inherit',
              cursor: 'pointer',
            }}
          >
            <TabIcon kit={parts.kit} name={tab.icon} />
            {phone ? <span style={{ whiteSpace: 'nowrap' }}>{tab.label}</span> : null}
          </button>
        )
      })}
    </div>
  )
}

export function PanelBody({ parts, route }: { parts: PanelParts; route: () => Route }) {
  const subject = useComputed(() => parts.shell.subjectOf(route()))
  const active = useComputed(() => {
    const s = parts.shell.subjectOf(route())
    return s ? parts.activeOf(s) : undefined
  })

  if (!subject || !active) return null

  const key = `${subjectKey(subject)}::${active.id}`
  const stableSubject = () => parts.shell.subjectOf(route()) ?? subject

  return (
    <div
      key={key}
      style={{
        minHeight: 0,
        minWidth: 0,
        flex: 1,
        overflowY: 'auto',
      }}
    >
      {active.render(stableSubject)}
    </div>
  )
}
