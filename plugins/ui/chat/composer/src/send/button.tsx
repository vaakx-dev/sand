import type { MenuAction } from '@sand/ui-shell/contract'
import type { IconName, Kit, MenuSpec } from '@sand/ui-kit/contract'
import { oneLine } from '@sand/util'
import { Watch } from '@sand/web-client/web/contract'
import { derive } from '@sand/reactive'
import type { Model } from '../model'

type Look = 'off' | 'send' | 'steer' | 'stop' | 'busy'

const icons: Record<Exclude<Look, 'busy'>, IconName> = { off: 'up', send: 'up', steer: 'steer', stop: 'stop' }

const titles: Record<Look, string> = {
  busy: 'Finishing dictation…',
  off: 'Send',
  send: 'Send',
  steer: 'Add to the running turn',
  stop: 'Stop',
}

const fill = 'bg-accent-500 text-accent-950 hover:bg-accent-400'

const idle = 'cursor-default bg-neutral-800 text-neutral-500'

const tones: Record<Look, string> = {
  busy: idle,
  off: idle,
  send: fill,
  steer: fill,
  stop: fill,
}

const lookOf = (model: Model): Look => {
  if (model.preparing.get()) return 'busy'
  const delivery = model.delivery.get()
  if (delivery === 'unreachable' || model.blocked.get() || model.holds.reason.get()) return 'off'
  if (model.stopTurn.get()) return 'stop'
  if (model.empty.get() && !model.activeInput.get()) return 'off'
  return model.running.get() ? 'steer' : 'send'
}

const offTitle = (model: Model) => {
  const held = model.holds.reason.get()
  if (held) return held
  if (model.delivery.get() === 'unreachable') return `Reconnecting to ${model.pcName.get()}`
  return model.blocked.get() ? "Remove the files that can't be attached" : 'Send'
}

const titleOf = (model: Model, look: Look) => {
  if (look === 'busy') return titles.busy
  if (look === 'off') return offTitle(model)
  if (model.delivery.get() === 'now') return titles[look]
  return `Send when ${model.pcName.get()} is back`
}

const menuOf = (model: Model, actions: () => MenuAction[]): MenuSpec | undefined => {
  const shown = actions()
  if (!shown.length) return undefined
  return { title: oneLine(model.text.get(), 60) || 'Message', actions: shown }
}

export const sendControl = (kit: Kit, model: Model, actions: () => MenuAction[], aside: () => (() => void) | undefined) => {
  const { contextMenu, icon, roundButton } = kit
  const look = derive(() => lookOf(model))
  const context = contextMenu()
  return (
    <span className="ml-1 inline-flex h-8 shrink-0 items-center touch:h-10">
      {roundButton(
        {
          circle: true,
          title: () => titleOf(model, look.get()),
          'aria-label': () => (look.get() === 'off' ? titles.off : titleOf(model, look.get())),
          disabled: () => model.preparing.get(),
          'aria-busy': () => String(model.preparing.get()),
          'aria-disabled': () => String(look.get() === 'off' || model.preparing.get()),
          class: () => tones[look.get()],
          ...context.target(
            ({ touch }) => {
              const action = look.get()
              if (action !== 'send' && action !== 'steer') return
              const found = touch ? aside() : undefined
              if (!found) return menuOf(model, actions)
              found()
              return undefined
            },
            () => void model.send(),
          ),
        },
        <Watch source={look}>{value => value === 'busy' ? kit.spinner('md') : icon(icons[value], 14, value === 'stop')}</Watch>,
      )}
      {context.view()}
    </span>
  )
}
