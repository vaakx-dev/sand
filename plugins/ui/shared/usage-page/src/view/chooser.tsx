import type { Kit } from '@sand/ui-kit/contract'
import { menuLabel } from '../integrations/label'
import { Control } from '../integrations/root'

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
  choose: (value: string) => void
  right?: boolean
}
export function Chooser({ kit, options, selected, title, choose, right }: Props) {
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
                    choose(option.key)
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
