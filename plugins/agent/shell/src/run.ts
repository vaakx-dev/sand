import { drain, spawn, type SpawnOptions, stream, unixNewlines } from '@sand/process-tree'
import { charStart } from '@sand/util'
import { Repeats } from './repeats'

const MAX_CAPTURE_CHARS = 262_144
const HALF_CAPTURE_CHARS = MAX_CAPTURE_CHARS / 2

function captureBuffer() {
  let head = ''
  let tail = ''
  let dropped = 0
  let overflowed = false

  function add(chunk: string) {
    if (!overflowed) {
      head += chunk
      if (head.length <= MAX_CAPTURE_CHARS) return
      overflowed = true
      const headEnd = charStart(head, HALF_CAPTURE_CHARS)
      const excess = head.slice(headEnd)
      head = head.slice(0, headEnd)
      const tailCut = charStart(excess, Math.max(0, excess.length - HALF_CAPTURE_CHARS))
      dropped = tailCut
      tail = excess.slice(tailCut)
      return
    }
    tail += chunk
    if (tail.length <= MAX_CAPTURE_CHARS) return
    const cut = charStart(tail, tail.length - HALF_CAPTURE_CHARS)
    dropped += cut
    tail = tail.slice(cut)
  }

  function text() {
    if (!overflowed) return head
    const trim = tail.length > HALF_CAPTURE_CHARS ? charStart(tail, tail.length - HALF_CAPTURE_CHARS) : 0
    const keptTail = trim ? tail.slice(trim) : tail
    const omitted = dropped + trim
    return `${head}\n… ${omitted} characters omitted …\n${keptTail}`
  }

  return { add, text }
}

export type Stop = 'silence' | 'repeats' | 'limit'

export interface Timeouts {
  silence: number
  limit: number
}

export interface RunOptions extends SpawnOptions, Timeouts {
  signal: AbortSignal
  onText?: (text: string) => void
}

const watchdog = ({ silence, limit }: Timeouts, stop: (reason: Exclude<Stop, 'repeats'>) => void) => {
  const started = performance.now()
  let heard = started
  const check = () => {
    const now = performance.now()
    if (now - started >= limit) return stop('limit')
    if (now - heard >= silence) return stop('silence')
    timer = setTimeout(check, Math.min(heard + silence, started + limit) - now)
  }
  let timer = setTimeout(check, Math.min(silence, limit))
  return {
    hear: () => {
      heard = performance.now()
    },
    clear: () => clearTimeout(timer),
  }
}

export const run = async (argv: string[], { signal, silence, limit, onText, ...options }: RunOptions) => {
  const started = performance.now()
  const { child, killTree } = spawn(argv, 'ignore', { priority: 'below-normal', ...options })
  let stopped: Stop | undefined
  let repeating: string | undefined
  let repeated: string | undefined
  const watch = watchdog({ silence, limit }, reason => {
    repeated = reason === 'silence' ? repeating : undefined
    stopped = repeated ? 'repeats' : reason
    void killTree()
  })
  const listen = (keep: (text: string) => void) => {
    const repeats = new Repeats()
    return (text: string) => {
      keep(text)
      onText?.(text)
      if (repeats.hear(text) === 'repeat') {
        repeating = repeats.sample ?? repeating
        return
      }
      repeating = undefined
      watch.hear()
    }
  }
  const stdout = captureBuffer()
  const stderr = captureBuffer()
  const streams = [
    stream(child.stdout, listen(stdout.add)),
    stream(child.stderr, listen(stderr.add)),
  ]
  const abort = () => void killTree()
  signal.addEventListener('abort', abort, { once: true })
  if (signal.aborted) abort()

  const code = await child.exited
  watch.clear()
  signal.removeEventListener('abort', abort)

  if (options.killOnClose) await killTree()
  await drain(streams)
  return { code, stopped, repeated, elapsedMs: performance.now() - started, stdout: unixNewlines(stdout.text()), stderr: unixNewlines(stderr.text()) }
}
