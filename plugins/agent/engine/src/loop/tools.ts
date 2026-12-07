import { errorResult, type Session, type ToolCallBlock, type ToolResultBlock } from '@sand/chats/contract'
import { concealBlock, type ToolContext } from '@sand/tools/contract'
import { errorMessage, tail, untilAborted } from '@sand/util'
import type { EngineContext } from '../context'
import { Interruption, toolContent, toolProgress, toolResult, toolStart } from '../contract'

interface Report {
  answer(result: ToolResultBlock): void
  output(call: ToolCallBlock, text: string): void
}

interface Calling {
  call: ToolCallBlock
  shown: ToolCallBlock
}

type CallContext = Omit<ToolContext, 'call' | 'progress' | 'conversation'> & { conversation: Session }

const stoppedText = ({ reason }: AbortSignal, byUser: string) => (reason instanceof Interruption ? reason.note : byUser)

const interruptedText = (signal: AbortSignal) => stoppedText(signal, 'Interrupted: the user stopped the turn before this call finished.')

const notRunText = (signal: AbortSignal) => stoppedText(signal, 'Not run: the user stopped the turn first.')

const MAX_PROGRESS_CHARS = 4_000
const MAX_PARALLEL_TOOLS = 6

const settle = async (ctx: EngineContext, { call, shown }: Calling, context: CallContext, report: Report) => {
  const progress = (text: string) => {
    const bounded = text.length > MAX_PROGRESS_CHARS ? tail(text, MAX_PROGRESS_CHARS) : text
    report.output(shown, bounded)
    ctx.emit(toolProgress, shown, bounded, context.conversation)
  }
  try {
    return await untilAborted(ctx.tools.run(call, { ...context, progress }), context.signal)
  } catch (error) {
    if (context.signal.aborted) return errorResult(call, interruptedText(context.signal))
    return errorResult(call, errorMessage(error))
  }
}

const runCall = async (ctx: EngineContext, calling: Calling, context: CallContext, report: Report) => {
  const result = await settle(ctx, calling, context, report)
  return { ...result, content: await ctx.waterfall(toolContent, result.content, context.conversation) }
}

const runTool = async (ctx: EngineContext, call: ToolCallBlock, context: CallContext, report: Report) => {
  if (context.signal.aborted) return report.answer(errorResult(call, notRunText(context.signal)))
  const shown = concealBlock(call, ctx.tools.secrets())
  ctx.emit(toolStart, shown, context.conversation, Date.now())
  const result = await runCall(ctx, { call, shown }, context, report)
  report.answer(await ctx.waterfall(toolResult, result, shown, context.conversation))
}

const batches = (calls: ToolCallBlock[], parallel: (call: ToolCallBlock) => boolean) =>
  calls.reduce<ToolCallBlock[][]>((found, call) => {
    const last = found.at(-1)
    if (last && parallel(call) && last.every(parallel)) last.push(call)
    else found.push([call])
    return found
  }, [])

const runLimited = async <T>(items: T[], limit: number, work: (item: T) => Promise<void>) => {
  if (items.length <= limit) {
    await Promise.all(items.map(work))
    return
  }
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const current = items[next++]!
      await work(current)
    }
  }
  await Promise.all(Array.from({ length: limit }, worker))
}

async function runTools(ctx: EngineContext, calls: ToolCallBlock[], context: CallContext, report: Report) {
  for (const batch of batches(calls, call => ctx.tools.parallel(call, context.conversation)))
    await runLimited(batch, MAX_PARALLEL_TOOLS, call => runTool(ctx, call, context, report))
}

export { runTools }
export type { CallContext, Report }
