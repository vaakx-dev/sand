import { threadSend } from '@sand/orchestrator/contract'
import type { SheetSpec } from '@sand/ui-shell/contract'
import { errorMessage } from '@sand/util'
import { div, show, sig } from '@vaakx-dev/vrui'
import type { Parts } from '../parts'

const newBotSheet = (parts: Parts): SheetSpec => {
  const { kit } = parts.ctx
  const work = sig('')
  const name = sig('')
  const creating = sig(false)
  const failure = sig('')
  const ready = () => Boolean(work.get().trim()) && !creating.get()

  const create = async (close: () => void) => {
    creating.set(true)
    failure.set('')
    try {
      const bot = await parts.store.create({ ...(name.get().trim() && { name: name.get().trim() }) })
      await parts.ctx.wire.call(threadSend, { session: bot.id, prompt: work.get().trim(), origin: 'user', clientRequestId: crypto.randomUUID() })
      close()
      parts.open(bot.id)
    } catch (error) {
      failure.set(errorMessage(error))
    } finally {
      creating.set(false)
    }
  }

  return {
    label: 'New bot',
    title: 'New bot',
    body: () =>
      div(
        { class: 'flex flex-col gap-4 pt-2' },
        kit.field(
          { label: 'What should it take care of?' },
          kit.textArea({ bindValue: work, rows: 3, maxLength: 20_000, placeholder: 'Plan my week and keep my inbox tidy.', onMount: node => node.focus() }),
        ),
        kit.field({ label: 'Name' }, kit.textInput({ bindValue: name, maxLength: 60, placeholder: 'Optional' })),
        show(
          () => Boolean(failure.get()),
          () => kit.errorText(() => failure.get()),
        ),
      ),
    foot: close => kit.primaryAction({ class: 'w-full', disabled: () => !ready(), onClick: () => void create(close) }, () => (creating.get() ? 'Creating…' : 'Create bot')),
  }
}

export { newBotSheet }
