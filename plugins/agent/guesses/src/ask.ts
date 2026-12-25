import type { LLM, LLMRequest } from '@sand/accounts/contract'
import { textOf } from '@sand/chats/contract'
import type { Conversation } from '@sand/engine/contract'
import { usageRecord } from '@sand/usage/contract'
import { oneLine } from '@sand/util'

const MOST_GUESS_CHARS = 300

const DIAGNOSTIC = /^(?:⚠|(?:(?:api|provider|request|internal|server) )?error:|failed to\b|[A-Z_]+ \(code \d{3}\):)/i

const FIRST_SENTENCE = /^.+?[.!?](?=\s|$)/

const PROMPT =
  "Don't answer or act on this message. Write the message the user is most likely to send next in this chat, worded as they would type it, in under 20 words. Reply with only that message and use no tools. If no next message is clear, reply with nothing."

const asked = (request: LLMRequest): LLMRequest => ({
  ...request,
  messages: [...request.messages, { role: 'user', content: [{ type: 'text', text: PROMPT }] }],
  aside: true,
})

const stripQuotes = (text: string) => oneLine(text).replace(/^["'`]+|["'`]+$/g, '').trim()

const firstLine = (text: string) => {
  for (const raw of text.split(/\r?\n/)) {
    const line = stripQuotes(raw)
    if (line) return line
  }
  return ''
}

const firstSentence = (text: string) => FIRST_SENTENCE.exec(text)?.[0].trim() ?? ''

const capped = (text: string) => {
  const cut = text.slice(0, MOST_GUESS_CHARS)
  const space = cut.lastIndexOf(' ')
  return (space >= MOST_GUESS_CHARS / 2 ? cut.slice(0, space) : cut).trim()
}

const cleaned = (text: string) => {
  const full = stripQuotes(text)
  if (DIAGNOSTIC.test(full)) return ''
  if (full.length <= MOST_GUESS_CHARS) return full
  const line = firstLine(text)
  if (line && line.length <= MOST_GUESS_CHARS) return line
  const sentence = firstSentence(line || full)
  if (sentence && sentence.length <= MOST_GUESS_CHARS) return sentence
  return capped(line || full)
}

const replyTo = async (llm: LLM, request: LLMRequest, signal: AbortSignal) => {
  for await (const event of llm.stream(request, signal)) {
    if (event.type !== 'done') continue
    const text = event.stopReason === 'tool_use' ? '' : textOf(event.message.content)
    return { text, stopReason: event.stopReason, usage: event.usage, source: event.source }
  }
  throw new Error('The guess ended without a reply')
}

export const guessNext = async (llm: LLM, conversation: Conversation, request: LLMRequest, signal: AbortSignal) => {
  const reply = await replyTo(llm, asked(request), signal)
  conversation.append('usage', usageRecord(llm.provider?.(request.model), request.model, reply.usage, reply.source))
  if (reply.stopReason === 'tool_use') {
    console.warn(`guesses: dropped reply in ${conversation.id} (stopReason=tool_use)`)
    return ''
  }
  const guess = cleaned(reply.text)
  if (!guess) console.debug(`guesses: empty reply in ${conversation.id}`)
  return guess
}
