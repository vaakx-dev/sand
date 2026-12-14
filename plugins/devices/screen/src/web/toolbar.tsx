import { useComputed } from '@sand/reactive'
import { Button, Input, Popover } from '@sand/ui'
import type { MenuAction } from '@sand/ui-shell/contract'
import { useState } from 'react'
import { ToolIcon } from './controls'

export interface MenuSpec {
  title: string
  actions: MenuAction[]
}

interface ToolbarProps {
  title: string
  active(): boolean
  label(): string
  menu(): MenuSpec
  buildTitle(): string
  dotClass(): string
  buildLabel(): string
  build(): void
  screenshot(): void
  overlay(): boolean
  toggleOverlay(): void
  pip(): boolean
  togglePip(): void
}

function DeviceMenu({ menu, close }: { menu: MenuSpec; close(): void }) {
  const [ask, setAsk] = useState<MenuAction['ask']>()
  const [value, setValue] = useState('')
  if (ask)
    return (
      <form
        className="flex flex-col gap-2 p-2"
        onSubmit={event => {
          event.preventDefault()
          if (ask.preview(value)) return
          close()
          void ask.run(value)
        }}
      >
        <label>
          {ask.tip}
          <Input autoFocus placeholder={ask.placeholder} value={value} onChange={e => setValue(e.target.value)} />
        </label>
        <Button type="submit" size="sm" disabled={!!ask.preview(value)}>
          {ask.submit}
        </Button>
      </form>
    )
  return (
    <div className="flex max-h-80 flex-col overflow-y-auto text-xs" aria-label={menu.title}>
      {menu.actions.map(action => (
        <button
          key={action.id}
          type="button"
          className={`rounded px-2 py-1.5 text-left hover:bg-neutral-800 ${action.active ? 'bg-neutral-800' : ''} ${action.danger ? 'text-danger-400' : ''}`}
          onClick={() => {
            if (action.ask) return setAsk(action.ask)
            close()
            void action.run()
          }}
        >
          {action.label}
        </button>
      ))}
    </div>
  )
}

export function DeviceToolbar(props: ToolbarProps) {
  const [menu, setMenu] = useState<MenuSpec>()
  const picker = (
    <button
      type="button"
      className="ui-control inline-flex h-6 min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 text-xs leading-none font-medium text-neutral-100"
      title={props.title}
      onClick={() => setMenu(menu ? undefined : props.menu())}
    >
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${useComputed(props.active) ? 'bg-success-400' : 'bg-neutral-600'}`} />
      <span className="min-w-0 flex-1 truncate text-left">{useComputed(props.label)}</span>
    </button>
  )
  return (
    <div className="flex shrink-0 items-center gap-1.5 border-b border-neutral-800 px-2 py-1.5">
      <div data-device-picker="" className="min-w-0 flex-1">
        <Popover
          open={!!menu}
          onOpenChange={open => {
            if (!open) setMenu(undefined)
          }}
          trigger={picker}
        >
          {menu && <DeviceMenu menu={menu} close={() => setMenu(undefined)} />}
        </Popover>
      </div>
      <button
        type="button"
        title={useComputed(props.buildTitle)}
        className="ui-control inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs leading-none text-neutral-200"
        onClick={props.build}
      >
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${useComputed(props.dotClass)}`} />
        {useComputed(props.buildLabel)}
      </button>
      <ToolIcon name="camera" title="Screenshot to chat" onClick={props.screenshot} />
      <ToolIcon name="eye" title="Toggle @eN accessibility overlay" active={props.overlay} onClick={props.toggleOverlay} />
      <ToolIcon name="expand" title="Toggle floating mini-player" active={props.pip} onClick={props.togglePip} />
    </div>
  )
}
