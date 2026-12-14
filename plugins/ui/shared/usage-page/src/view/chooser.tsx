import type { Kit } from '@sand/ui-kit/contract'
import { menuLabel } from '../integrations/label'
import { Control } from '../integrations/root'

import { memo } from 'react'

interface Option {
  key: string
  label: string
  online?: boolean
}
interface Props {
  kit: Kit
  options: Option[]
  selected: Option
  title: string
  choice: { set(value: string): void }
  right?: boolean
}
function Menu({ kit, options, selected, title, choice, right }: Props) {
  if (options.length < 2) return null
  return (
    <Control
      build={() =>
        kit.dropdown({
          placement: right ? 'below-right' : 'below-left',
          trigger: press => kit.secondaryAction({ ...press, title, class: right ? 'max-w-40' : 'max-w-48' }, menuLabel(selected.label), kit.icon('down', 'sm')),
          items: close =>
            options.map(option =>
              kit.choiceItem(
                {
                  selected: () => selected.key === option.key,
                  onClick: () => {
                    choice.set(option.key)
                    close()
                  },
                },
                option.online === undefined ? null : kit.dot(option.online ? 'accent' : 'neutral'),
                menuLabel(option.label, true),
              ),
            ),
        })
      }
    />
  )
}

const sameOption = (a: Option, b: Option) => a.key === b.key && a.label === b.label && a.online === b.online

export const Chooser = memo(
  Menu,
  (a, b) =>
    a.kit === b.kit &&
    a.choice === b.choice &&
    a.title === b.title &&
    a.right === b.right &&
    sameOption(a.selected, b.selected) &&
    a.options.length === b.options.length &&
    a.options.every((option, index) => sameOption(option, b.options[index]!)),
)
