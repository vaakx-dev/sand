import type { Feedback, Message, TextBlock } from '..'

const pattern = /^<(stop-feedback|note) source="([^"]+)"( hidden="true")?>([\s\S]*)<\/\1>$/
const LEGACY_NUDGE_PREFIX = 'Your last reply was empty.'

export const stopFeedback = (source: string, text: string): TextBlock => ({
  type: 'text',
  text: `<stop-feedback source="${source}">\n${text.trim()}\n</stop-feedback>`,
})

export const noteBlock = (source: string, text: string): TextBlock => ({
  type: 'text',
  text: `<note source="${source}">\n${text.trim()}\n</note>`,
})

export const internalNoteBlock = (source: string, text: string): TextBlock => ({
  type: 'text',
  text: `<note source="${source}" hidden="true">\n${text.trim()}\n</note>`,
})

export const readFeedback = (text: string): Feedback | undefined => {
  const match = pattern.exec(text.trim())
  if (!match) return undefined
  return { source: match[2]!, text: match[4]!.trim(), ...(match[3] && { hidden: true }) }
}

export const isInternalFeedback = (feedback: Feedback) =>
  Boolean(feedback.hidden) || (feedback.source === 'sand' && feedback.text.startsWith(LEGACY_NUDGE_PREFIX))

export const feedbackOnly = (message: Message) =>
  message.content.length > 0 && message.content.every(block => block.type === 'text' && readFeedback(block.text))

export const feedbackLine = (feedback: Feedback) => feedback.text.split('\n')[0]!.trim()
