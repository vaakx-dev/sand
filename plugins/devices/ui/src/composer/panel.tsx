import { reactView } from '@sand/device-screen/web'
import { useSignal, type Derive } from '@sand/reactive'
import { ListRow } from '@sand/ui'
import { Dot } from '../status/dot'
import { toneOf } from '../status/words'
import type { Ui } from '../ui'
import type { PcChoice } from './choices'
import type { ThreadPlace } from './thread-pc'

export function pcPanel(ui: Ui, pc: ThreadPlace['pc'], choices: Derive<PcChoice[]>, pick: (choice: PcChoice) => void) {
  function Choices() {
    const list = useSignal(choices)
    const selected = useSignal(pc)
    return (
      <div className="flex flex-col">
        {list.map(choice => (
          <ListRow
            key={choice.view.id}
            active={choice.view.id === selected}
            disabled={choice.blocked === 'offline' || choice.blocked === 'missing'}
            onClick={() => pick(choice)}
            leading={<Dot tone={toneOf(choice.view.status)} label={choice.meta} />}
            title={ui.data.nameOf(choice.view.id)}
            trailing={choice.meta}
          />
        ))}
      </div>
    )
  }

  return reactView(<Choices />)
}
