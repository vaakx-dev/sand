import { derive, type Sig, sig, untrack, useSignal } from '@sand/reactive'
import { Button, Icon, Popover, useSandTheme } from '@sand/ui'
import type { Kit } from '@sand/ui-kit/contract'
import type { Subject } from '@sand/ui-shell/contract'
import { ChevronDown, GitBranch, GitCommitHorizontal } from 'lucide'
import { useEffect, useMemo, useRef, useState } from 'react'
import { type Action, type ActionId, actionsFor, type GitFacts, nextAction, stateText } from './actions'

export type Failure = 'report' | 'raise'

export interface HeaderModel {
  factsOf(subject: Subject): GitFacts | undefined
  renew(place: { device: string; cwd: string }): void
  run(subject: () => Subject, busy: Sig<string | undefined>): (id: ActionId, failure: Failure) => Promise<void>
}

const RENEW_MS = 2 * 60_000

function branchBase(facts: GitFacts | undefined) {
  const local = facts?.local
  return local?.defaultBranch && !local.isDefault ? `from ${local.defaultBranch}` : ''
}

export function GitHeader({ kit, model, subject }: { kit: Kit; model: HeaderModel; subject: () => Subject }) {
  const { tokens } = useSandTheme()
  const [busySig] = useState(() => sig<string | undefined>(undefined))
  const [menuOpen, setMenuOpen] = useState(false)
  const busy = useSignal(busySig)
  const factsRef = useRef(() => model.factsOf(subject()))
  factsRef.current = () => model.factsOf(subject())
  const factsDerived = useMemo(() => derive(() => factsRef.current()), [])
  useEffect(() => () => factsDerived.dispose(), [factsDerived])
  const facts = useSignal(factsDerived)

  useEffect(() => {
    const renew = () => {
      const { device, cwd } = untrack(subject)
      if (cwd) model.renew({ device, cwd })
    }
    renew()
    const timer = setInterval(renew, RENEW_MS)
    return () => clearInterval(timer)
  }, [model, subject])

  if (!facts) return null

  const actions = actionsFor(facts)
  const label = busy ?? nextAction(actions)?.label ?? 'Nothing to commit'
  const endText = stateText(facts)
  const canOpen = actions.length > 0 && busy === undefined
  const runAction = model.run(subject, busySig)

  const handleSelect = (action: Action, event: MouseEvent) => {
    setMenuOpen(false)
    if (action.id === 'discard') {
      kit.confirm(event)({
        id: 'discard',
        label: action.label,
        danger: true,
        confirm: "Discard every uncommitted change in this folder, new files too? This can't be undone.",
        run: () => runAction('discard', 'raise'),
      })
      return
    }
    void runAction(action.id, 'report')
  }

  return (
    <div
      data-part="git-header"
      style={{
        display: 'flex',
        flexShrink: 0,
        flexDirection: 'column',
        borderBottom: `1px solid ${tokens.borderColor}`,
        padding: 6,
        gap: 2,
      }}
    >
      {facts.local.branch !== undefined ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            minHeight: 32,
            padding: '4px 8px',
            fontSize: 12,
            color: tokens.color,
          }}
        >
          <span style={{ display: 'inline-flex', color: tokens.colorMuted, flexShrink: 0 }}>
            <Icon node={GitBranch} size={14} />
          </span>
          <span
            style={{
              flex: 1,
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
            }}
          >
            {facts.local.branch}
          </span>
          {branchBase(facts) ? (
            <span style={{ fontSize: 11, color: tokens.colorMuted, flexShrink: 0 }}>{branchBase(facts)}</span>
          ) : null}
        </div>
      ) : null}

      <Popover
        open={menuOpen && canOpen}
        onOpenChange={setMenuOpen}
        placement="bottom-start"
        trigger={
          <button
            type="button"
            disabled={!canOpen}
            aria-haspopup={canOpen ? 'menu' : undefined}
            onClick={() => canOpen && setMenuOpen(open => !open)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              width: '100%',
              minHeight: 32,
              padding: '4px 8px',
              borderRadius: 6,
              border: 'none',
              background: 'transparent',
              color: tokens.color,
              fontSize: 13,
              fontFamily: 'inherit',
              cursor: canOpen ? 'pointer' : 'default',
              textAlign: 'left',
            }}
          >
            <span style={{ display: 'inline-flex', color: tokens.colorMuted, flexShrink: 0 }}>
              <Icon node={GitCommitHorizontal} size={14} />
            </span>
            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
            {endText ? <span style={{ fontSize: 11, color: tokens.colorMuted, flexShrink: 0 }}>{endText}</span> : null}
            {canOpen ? (
              <span style={{ display: 'inline-flex', color: tokens.colorMuted, flexShrink: 0 }}>
                <Icon node={ChevronDown} size={14} />
              </span>
            ) : null}
          </button>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 180 }}>
          {actions.map(action => (
            <Button
              key={action.id}
              size="sm"
              variant={action.id === 'discard' ? 'danger' : 'ghost'}
              onClick={event => handleSelect(action, event.nativeEvent)}
              style={{ justifyContent: 'flex-start', width: '100%' }}
            >
              {action.label}
            </Button>
          ))}
        </div>
      </Popover>
    </div>
  )
}
