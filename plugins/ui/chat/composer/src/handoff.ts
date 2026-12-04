import type { ComposerContent } from './contract'
import type { Model } from './model'

export const restorer =
  (model: Model, focusEnd: () => void) =>
  ({ text, content }: ComposerContent) => {
    const typed = model.text.get().trim()
    model.records.add(content.flatMap(block => (block.type === 'context' ? block.records : [])))
    model.text.set(typed && text ? `${typed}\n\n${text}` : typed || text)
    model.attached.update(list => [...list, ...content.filter(block => block.type !== 'context')])
    focusEnd()
  }
