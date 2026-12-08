import { secretMark, type ToolCallBlock, type ToolResultBlock, type ToolResultContent } from '@sand/chats/contract'
import type { Conversation } from '@sand/engine/contract'
import type { Act, Gate, Tool, ToolContext, ToolOutput } from './contract'
import { elide, errorMessage, plural, untilAborted } from '@sand/util'
import { z } from 'zod'
import { spec } from './catalog/spec'

interface Hooks {
  gate: Gate | undefined
  allowed(act: Act): boolean
  hint(tool: Tool, input: unknown): string | undefined
}

const defaultTimeoutMs = 120_000
const MAX_TOOL_RESULT_CHARS = 524_288

const capBlock = (block: ToolResultContent): ToolResultContent =>
  block.type === 'text' && block.text.length > MAX_TOOL_RESULT_CHARS
    ? { ...block, text: elide(block.text, MAX_TOOL_RESULT_CHARS, 'narrow the query or output') }
    : block

const contentOf = (output: ToolOutput): ToolResultContent[] => {
  const blocks: ToolResultContent[] = typeof output === 'string' ? [{ type: 'text', text: output || '(no output)' }] : output
  return blocks.map(capBlock)
}

const result = (call: ToolCallBlock, text: string, isError?: boolean): ToolResultBlock => ({
  type: 'tool_result',
  callId: call.id,
  content: contentOf(text),
  ...(isError ? { isError } : {}),
})

const stoppedText = (tool: Tool, timeoutMs: number) =>
  `${tool.name} was stopped after ${plural(timeoutMs / 60_000, 'minute')}, its time limit. Its work may be half done: check what it changed before retrying, and split slow work into smaller steps.`

const refusedText = (tool: Tool, { effect }: Act) => `${tool.name} isn't available to this agent for this call: the call would ${effect}, which this agent may not do.`

const timerFor = (timeoutMs: number, deadline: AbortController) => (Number.isFinite(timeoutMs) ? setTimeout(() => deadline.abort(), timeoutMs) : undefined)

const withHint = (content: ToolResultContent[], hint: string | undefined): ToolResultContent[] => (hint ? [...content, { type: 'text', text: hint }] : content)

const invalidInputText = (tool: Tool, error: z.ZodError) =>
  `Invalid input:\n${z.prettifyError(error)}\n\nExpected input schema:\n${JSON.stringify(spec(tool).inputSchema)}`

export const actOf = (tool: Tool, input: unknown, conversation: Conversation): Act => tool.act?.(input, conversation) ?? { effect: tool.effect ?? 'run' }

export const run = async (tool: Tool | undefined, call: ToolCallBlock, context: Omit<ToolContext, 'call'>, { gate, allowed, hint }: Hooks): Promise<ToolResultBlock> => {
  if (!tool) return result(call, `Unknown tool: ${call.name}`, true)
  if (call.malformed !== undefined) return result(call, JSON.stringify({ INVALID_JSON: tool.secret?.length ? secretMark : call.malformed }), true)
  const parsed = tool.input.safeParse(call.input)
  if (!parsed.success) return result(call, invalidInputText(tool, parsed.error), true)
  const act = actOf(tool, parsed.data, context.conversation)
  if (!allowed(act)) return result(call, refusedText(tool, act), true)
  const refusal = await gate?.(act, tool, { ...context, call })
  if (refusal) return result(call, refusal, true)
  const timeoutMs = tool.timeoutMs ?? defaultTimeoutMs
  const deadline = new AbortController()
  const timer = timerFor(timeoutMs, deadline)
  const signal = AbortSignal.any([context.signal, deadline.signal])
  try {
    const output = await untilAborted(
      Promise.try(() => tool.run(parsed.data, { ...context, signal, call })),
      deadline.signal,
    )
    return { type: 'tool_result', callId: call.id, content: withHint(contentOf(output), hint(tool, parsed.data)) }
  } catch (error) {
    if (deadline.signal.aborted) return result(call, stoppedText(tool, timeoutMs), true)
    return result(call, errorMessage(error), true)
  } finally {
    clearTimeout(timer)
  }
}
