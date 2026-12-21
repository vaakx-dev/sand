import { Fragment } from 'react'
import { Watch } from '@sand/web-client/web/contract'
import type { WaitLine, Waiting } from '@sand/chat/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { errorMessage, tildeHome } from '@sand/util'
import { sig } from '@sand/reactive'
import type { Model, Question } from './model'
import { asked, choicesOf, sentence } from './question'

const questionFor =
  (model: Model, { thread, reason }: Waiting) =>
  () =>
    model.all.get().find(({ decision }) => decision.conversation === thread && decision.call === reason.call && decision.outcome === 'waiting')

const answers = (kit: Kit, model: Model, question: Question) => {
  const busy = sig(false)
  const failure = sig('')
  const send = (choice: ReturnType<typeof choicesOf>[number]) => {
    busy.set(true)
    model.answer(question, choice.answer).catch(error => {
      failure.set(errorMessage(error))
      busy.set(false)
    })
  }
  return (
    <>
      {choicesOf(question.decision).map((choice, index) => (
        <Fragment key={choice.answer}>
          {kit.quietButton({ size: 'sm', strong: index === 0, disabled: () => busy.get(), onClick: () => send(choice) }, choice.label)}
        </Fragment>
      ))}
      <Watch source={failure}>{text => (text ? kit.errorText(text) : null)}</Watch>
    </>
  )
}

const line = (kit: Kit, model: Model, question: Question) => (
  <div className="flex min-h-6 min-w-0 flex-wrap items-center gap-2 text-xs text-neutral-500">
    <div className="flex min-w-48 flex-1 items-baseline gap-2">
      <span className="shrink-0">{sentence(asked(question.decision))}</span>
      <code className="min-w-0 whitespace-pre-wrap wrap-anywhere text-neutral-300">{tildeHome(question.decision.summary)}</code>
    </div>
    <div className="flex flex-wrap items-center gap-1">{answers(kit, model, question)}</div>
  </div>
)

export const permissionLine = (kit: Kit, model: Model): WaitLine => ({
  kind: 'permission',
  render: waiting => {
    const found = questionFor(model, waiting)
    return (
      <div className="min-w-0 flex-1">
        <Watch source={() => found()?.decision.id}>
          {() => {
            const question = found()
            return question ? line(kit, model, question) : null
          }}
        </Watch>
      </div>
    )
  },
})
