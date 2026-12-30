import { jobNote, jobOutput, type JobWork } from '@sand/jobs/contract'
import { type CommandSpec, outputTail, type OutputSnapshot } from '@sand/command-keeper/contract'
import type { ShellProcess } from '@sand/shell/contract'
import type { Context } from 'drydock'

const reported = 4_000
const noteEvery = 1_000

const lastLine = (text: string) =>
  Bun.stripANSI(text)
    .split(/[\r\n]/)
    .findLast(line => line.trim())
    ?.trim() ?? ''

export function commandWork(ctx: Context, { id, label }: CommandSpec, snapshot?: OutputSnapshot) {
  const output = outputTail(snapshot)
  let timer: Timer | undefined
  const note = () => {
    timer = undefined
    const text = lastLine(output.last(500))
    if (text) ctx.emit(jobNote, { id, label, text })
  }
  function onText(text: string) {
    output.write(text)
    ctx.emit(jobOutput, id, text)
    timer ??= setTimeout(note, noteEvery)
  }
  function work(running: ShellProcess): JobWork {
    return async signal => {
      const kill = () => void running.kill().catch(error => ctx.report(error))
      signal.addEventListener('abort', kill, { once: true })
      if (signal.aborted) kill()
      const code = await running.exited.finally(() => {
        signal.removeEventListener('abort', kill)
        clearTimeout(timer)
      })
      const result = `${output.last(reported) || '(no output)'}\n[exit code ${code}]`
      if (code !== 0) throw new Error(result)
      return result
    }
  }
  return { onText, work, read: output.read, output: output.last }
}
