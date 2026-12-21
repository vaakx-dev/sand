import { Input } from '@sand/ui'
import type { MenuAction, MenuAsk, MenuChoice } from '@sand/ui-shell/contract'
import { errorMessage } from '@sand/util'
import { Fragment, useState } from 'react'
import { dangerAction, primaryAction, quietButton, secondaryAction } from '../buttons/button'
import type { MenuRequest } from './menu'
import { errorText } from '../fields/field'
import { icon } from '../icons/lucide'
import { classes, content } from '../live'
import { choiceCheck, menuItem, menuSeparator } from '../menus/menu-item'

function Ask({ ask, close }: { ask: MenuAsk; close: () => void }) {
  const [text, setText] = useState('')
  const preview = text.trim() ? ask.preview(text) : undefined
  return (
    <form
      className="flex flex-col gap-2 p-1"
      onSubmit={event => {
        event.preventDefault()
        if (!preview) return
        close()
        void ask.run(text)
      }}
    >
      <Input
        appearance="bare"
        autoFocus
        className="ui-input h-8 px-3 text-sm touch:h-10 touch:text-base"
        placeholder={ask.placeholder}
        aria-label={ask.tip}
        value={text}
        onChange={event => setText(event.target.value)}
      />
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-xs text-neutral-400">{preview ?? (text.trim() ? `Try ${ask.placeholder}` : '')}</span>
        {primaryAction({ type: 'submit', disabled: !preview }, ask.submit)}
      </div>
    </form>
  )
}

interface Step {
  action: MenuAction
  close(): void
  back(): void
  size: 'sm' | 'md'
}
function Confirm({ action, close, back, size }: Step) {
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string>()
  const submit = async (answer: MenuChoice) => {
    setBusy(true)
    setFailure(undefined)
    try {
      await answer.run()
      close()
    } catch (error) {
      setFailure(errorMessage(error))
      setBusy(false)
    }
  }
  return (
    <div className="ui-confirm-card flex flex-col">
      <h2 className="ui-confirm-title">{action.label}</h2>
      <p className="ui-confirm-body">{action.confirm}</p>
      {failure && errorText(failure)}
      <div className="ui-confirm-actions flex flex-wrap justify-end gap-2">
        {secondaryAction({ size, onClick: back, autofocus: true }, 'Cancel')}
        {(action.choices ?? [action]).map(answer => (
          <Fragment key={answer.id}>{dangerAction({ size, disabled: busy, onClick: () => submit(answer) }, answer.label)}</Fragment>
        ))}
      </div>
    </div>
  )
}

export function Items({ request, close }: { request: MenuRequest; close(): void }) {
  const { actions, touch } = request
  const size = touch ? 'md' : 'sm'
  const [current, setCurrent] = useState(() => actions.find(action => action.id === request.step))
  const [expanded, setExpanded] = useState(request.expand)
  const back = request.step ? close : () => setCurrent(undefined)
  if (current?.confirm) return <Confirm action={current} close={close} back={back} size={size} />
  if (current?.ask) return <Ask ask={current.ask} close={close} />
  const tiles = touch ? actions.filter(action => action.quick || action.tile) : []
  const rest = actions.filter(action => !tiles.includes(action))
  const reserveIcon = rest.some(action => action.icon)
  const finish = (item: MenuChoice) => {
    close()
    void item.run()
  }
  const choose = (action: MenuAction) => {
    if (action.confirm || (action.ask && !action.choices)) return setCurrent(action)
    if (action.choices) return setExpanded(expanded === action.id ? undefined : action.id)
    finish(action)
  }
  const choices = (action: MenuAction) => (
    <span className="flex min-w-0 flex-wrap items-center gap-1">
      {action.choices?.map(choice => (
        <Fragment key={choice.id}>
          {quietButton({ size, role: 'menuitem', title: choice.tip, class: 'max-w-full', surface: 'raised', onClick: () => finish(choice) }, <span className="min-w-0 truncate">{choice.label}</span>)}
        </Fragment>
      ))}
      {action.ask && quietButton({ size, role: 'menuitem', title: action.ask.tip, onClick: () => setCurrent(action) }, '…')}
    </span>
  )
  const active = tiles.find(action => action.id === expanded)
  return (
    <>
      {tiles.length > 0 && (
        <div className="grid gap-2 px-1 pb-2" style={{ gridTemplateColumns: `repeat(${tiles.length},minmax(0,1fr))` }}>
          {tiles.map(action => (
            <button
              key={action.id}
              type="button"
              role="menuitem"
              aria-pressed={action.active || action === active}
              className={classes(
                'ui-control flex min-w-0 flex-col items-center gap-1 bg-neutral-800 px-1 py-3 text-sm aria-pressed:bg-neutral-700',
                action.danger && 'text-danger-400',
              )}
              onClick={() => choose(action)}
            >
              {action.icon && icon(action.icon, 'lg')}
              <span className="max-w-full truncate">{action.label}</span>
            </button>
          ))}
        </div>
      )}
      {active && choices(active)}
      {rest.map((action, index) => (
        <Fragment key={action.id}>
          {index > 0 && action.group !== rest[index - 1]?.group && menuSeparator()}
          {action.choices && !action.confirm ? (
            <div className={classes('flex min-w-0 items-start gap-3 py-1 text-sm', touch ? 'px-3' : 'px-2')}>
              {reserveIcon && <span className="inline-flex w-4 shrink-0 justify-center text-neutral-400">{action.icon && icon(action.icon)}</span>}
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span>{action.label}</span>
                {choices(action)}
              </div>
            </div>
          ) : (
            menuItem(
              { size, reserveIcon, icon: action.icon, tone: action.danger ? 'danger' : undefined, onClick: () => choose(action) },
              <span className="min-w-0 flex-1 truncate">{action.label}</span>,
              choiceCheck(!!action.active),
              action.count && content(action.count),
            )
          )}
        </Fragment>
      ))}
    </>
  )
}
