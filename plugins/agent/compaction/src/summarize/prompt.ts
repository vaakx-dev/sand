import { summaryFormat } from './format'

const NO_REPLY = "Don't continue the conversation, answer it or call tools."

const system = `You summarize a conversation between a user and an AI assistant so the assistant can carry on from the summary and its system prompt alone. It can be about anything: code, research, planning, writing or everyday chat.

Keep what the current work needs and drop work that is finished or stale. Treat the assistant's current memory and plan in its system prompt as the source of truth, and drop any earlier decisions, rules, or plans from the transcript or <previous-summary> that have been superseded, retired, or contradicted by updated memory or plan entries.

${NO_REPLY}`

const FORMAT = `Output only the summary. ${summaryFormat}`

const FRESH = 'Summarize the transcript in <conversation> tags above.'

const UPDATE =
  'The transcript in <conversation> tags above continues the conversation summarized in <previous-summary>. Update that summary with it, dropping any earlier decisions, rules, or plans from <previous-summary> or the transcript that have been superseded, retired, or contradicted.'

const IN_CONTEXT = `Stop here. Summarize this conversation so you can carry on from the summary and your system prompt alone. Leave out what your system prompt already says, and treat the current memory and plan in your system prompt as the source of truth. If the conversation starts with an earlier summary, keep only what the current work still needs and drop any earlier decisions, rules, or plans that have been superseded, retired, or contradicted by updated memory or plan entries.

${NO_REPLY}`

const focus = (instructions?: string) => instructions && `Additional focus: ${instructions}`

const inContextText = (instructions?: string) => [IN_CONTEXT, FORMAT, focus(instructions)].filter(Boolean).join('\n\n')

const promptText = (conversation: string, previous?: string, instructions?: string) =>
  [
    `<conversation>\n${conversation}\n</conversation>`,
    previous && `<previous-summary>\n${previous}\n</previous-summary>`,
    previous ? UPDATE : FRESH,
    FORMAT,
    focus(instructions),
  ]
    .filter(Boolean)
    .join('\n\n')

export { inContextText, promptText, system }
