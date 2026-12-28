import type { Message, ModelContent, ToolResultContent } from '@sand/chats/contract'
import type { Media } from '@sand/media/contract'
import { expect, test } from 'bun:test'
import { deliver } from '../src/apps/deliver'
import { claudeBody } from '../src/claude/body'
import { chatMessages } from '../src/compat/messages'
import type { AppSession } from '../src/contract'
import { openaiInput } from '../src/openai/input'

const media: Media = { put: () => ({ hash: '', size: 0, mediaType: '' }), putFile: async () => ({ hash: '', size: 0, mediaType: '' }), path: () => '', data: () => undefined, exclude: () => {}, include: () => {}, inUse: () => () => {} }
const reading = { media, images: true }
const large = 'start' + '𝄞'.repeat(300_000) + 'end'

test('saved duplicate calls produce one provider pair and ambiguous calls cannot claim a result', () => {
  const call = { type: 'tool_call', id: 'one', name: 'look', input: {} } as const
  const history = (name: string): Message[] => [
    { role: 'assistant', content: [call, { ...call, name }] },
    { role: 'user', content: [{ type: 'tool_result', callId: 'one', content: [{ type: 'text', text: 'seen' }] }] },
  ]
  expect(openaiInput(history('look'), reading)).toMatchObject([
    { type: 'function_call', call_id: 'one', name: 'look' },
    { type: 'function_call_output', call_id: 'one', output: 'seen' },
  ])
  expect(openaiInput(history('save'), reading)).toMatchObject([{ type: 'message', role: 'assistant' }])
})

function textOf(block: ToolResultContent) {
  if (block.type !== 'text') throw new Error('Expected text')
  return block.text
}

function serialize(input: unknown, text: string) {
  const block = { type: 'text', text } as const
  const messages: Message[] = [
    { role: 'assistant', content: [block, { type: 'tool_call', id: 'c', name: 'write', input }] },
    { role: 'user', content: [{ type: 'tool_result', callId: 'c', content: [block] }, block] },
  ]
  const openai = openaiInput(messages, reading)
  const compat = chatMessages('', messages, reading, name => name)
  const claude = claudeBody({ messages, system: '', tools: [] }, { model: 'm', maxTokens: 100, efforts: [], fast: false }, false, media)
  const sent: ModelContent[] = []
  const answers: ToolResultContent[] = []
  const app: AppSession = {
    send: content => sent.push(...content),
    answer: (_, result) => answers.push(...result.content),
    interrupt: async () => {},
    close: async () => {},
  }
  deliver(app, { messages, waiting: [], lead: [], replay: true })
  deliver(app, { messages, waiting: ['c'], lead: [], replay: false })
  return { openai, compat, claude: claude.messages, sent: sent.map(textOf), answers: answers.map(textOf) }
}

function check(input: unknown, text: string) {
  const { openai, compat, claude, sent, answers } = serialize(input, text)
  const json = String(openai[1]!.arguments)
  const output = String(openai[2]!.output)
  const value: unknown = JSON.parse(json)
  expect(compat).toMatchObject([
    { content: output, tool_calls: [{ function: { arguments: json } }] },
    { content: output },
    { content: output },
  ])
  expect(openai[0]).toMatchObject({ content: [{ text: output }] })
  expect(openai[3]).toMatchObject({ content: [{ text: output }] })
  expect(claude).toMatchObject([
    { content: [{ text: output }, { input: value }] },
    { content: [{ content: [{ text: output }] }, { text: output }] },
  ])
  expect(sent.slice(1)).toEqual([`[You called write(${json}) as call c]`, '[Result of call c]', output, output])
  expect(answers).toEqual([output, output])
  expect(Buffer.byteLength(sent[0]!)).toBeLessThanOrEqual(512 * 1024)
  return { json, value, output }
}

test('ordinary arguments and text retain their exact serialization across providers', () => {
  const input = { path: 'notes', content: 'a\tb\n"quoted"', nested: { flag: true } }
  const text = 'first\n\nsecond'
  const { json, output } = check(input, text)
  expect(json).toBe(JSON.stringify(input))
  expect(output).toBe(text)
})

test('oversized arguments and output keep metadata and both Unicode ends without changing the source', () => {
  const input = { path: 'notes', action: 'write', content: large }
  const { json, value, output } = check(input, large)
  expect(Buffer.byteLength(json)).toBeLessThan(1_048_576)
  expect(value).toMatchObject({ path: 'notes', action: 'write', _truncated: true, _bytes: Buffer.byteLength(JSON.stringify(input)), content: expect.stringMatching(/^start𝄞+[^𝄞]+𝄞+end$/u) })
  expect(Buffer.byteLength(output)).toBeLessThanOrEqual(512 * 1024)
  expect(output).toMatch(/^start𝄞+\n\[… \d+ bytes omitted; .*history_read.*\]\n𝄞+end$/u)
  expect(input.content).toBe(large)
})

test('joining individually small text parts does not create an oversized tool result', () => {
  const block = { type: 'text', text: 'a'.repeat(400_000) } as const
  const messages: Message[] = [
    { role: 'assistant', content: [{ type: 'tool_call', id: 'c', name: 'read', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', callId: 'c', content: [block, block, block] }] },
  ]
  const output = String(openaiInput(messages, reading)[1]!.output)
  expect(Buffer.byteLength(output)).toBeLessThanOrEqual(512 * 1024)
  expect(output).toContain('bytes omitted')
  expect(chatMessages('', messages, reading, name => name)[1]!.content).toBe(output)
})

test('an argument deeper than the JSON encoder stack still has a replayable summary', () => {
  let input: unknown = large
  for (let i = 0; i < 100_000; i++) input = { nested: input }
  expect(check(input, 'done').value).toMatchObject({ _truncated: true })
})

test('deeply nested strings compact and large arrays fall back to a valid summary', () => {
  let nested: unknown = large
  for (let i = 0; i < 100; i++) nested = { next: nested }
  for (const input of [{ nested }, { values: Array(300_000).fill('row') }, Array(300_000).fill('row')]) {
    const { json, value } = check(input, 'done')
    expect(value).toMatchObject({ _truncated: true, _bytes: Buffer.byteLength(JSON.stringify(input)) })
    expect(Buffer.byteLength(json)).toBeLessThan(1_048_576)
  }
})
