import type { Job } from '@sand/jobs/contract'

const MIN_POLL_SLEEP_SECONDS = 10

const UNIT_SECONDS: Record<string, number> = {
  '': 1,
  s: 1,
  m: 60,
  h: 3600,
  d: 86_400,
}

const SKIP_KEYWORDS = new Set(['then', 'do', 'else', 'elif', 'time', '!', 'exec'])

const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/

const SEGMENT_SPLIT = /&&|\|\||[;|&()\n\r{}]/

function stripQuoted(command: string) {
  let out = ''
  let quote: "'" | '"' | undefined
  for (let index = 0; index < command.length; index++) {
    const char = command[index]!
    if (quote === "'") {
      if (char === "'") quote = undefined
      continue
    }
    if (quote === '"') {
      if (char === '\\' && index + 1 < command.length) {
        index++
        continue
      }
      if (char === '"') quote = undefined
      continue
    }
    if (char === "'" || char === '"') {
      quote = char
      out += ' '
      continue
    }
    out += char
  }
  return out
}

function parseDuration(token: string) {
  const match = /^(\d+(?:\.\d+)?|\.\d+)([smhd])?$/i.exec(token)
  if (!match) return undefined
  const amount = Number(match[1])
  const unit = (match[2] ?? '').toLowerCase()
  const multiplier = UNIT_SECONDS[unit]
  return Number.isFinite(amount) && multiplier ? amount * multiplier : undefined
}

function commandName(token: string) {
  const base = token.split(/[\\/]/).pop() ?? token
  return base.toLowerCase().replace(/\.exe$/, '')
}

function isSecondsFlag(flag: string) {
  const lower = flag.toLowerCase()
  return lower.length >= 2 && '-seconds'.startsWith(lower)
}

function isMillisecondsFlag(flag: string) {
  const lower = flag.toLowerCase()
  return lower.length >= 2 && ('-milliseconds'.startsWith(lower) || lower === '-ms')
}

function parseStartSleep(args: string[]) {
  let seconds = 0
  for (let index = 0; index < args.length; index++) {
    const token = args[index]!
    const [flag, inline] = token.split(':', 2)
    if (isSecondsFlag(flag!)) {
      const value = Number(inline ?? args[++index])
      if (Number.isFinite(value) && value > 0) seconds += value
      continue
    }
    if (isMillisecondsFlag(flag!)) {
      const value = Number(inline ?? args[++index])
      if (Number.isFinite(value) && value > 0) seconds += value / 1000
      continue
    }
    if (token.startsWith('-')) continue
    const duration = parseDuration(token)
    if (duration !== undefined) seconds += duration
  }
  return seconds
}

function parseWindowsTimeout(args: string[]) {
  for (let index = 0; index < args.length; index++) {
    const token = args[index]!.toLowerCase()
    if (token === '/t') {
      const value = Number(args[index + 1])
      return Number.isFinite(value) && value > 0 ? value : 0
    }
    if (token.startsWith('/t:')) {
      const value = Number(token.slice(3))
      return Number.isFinite(value) && value > 0 ? value : 0
    }
  }
  return 0
}

function segmentSleepSeconds(segment: string) {
  const tokens = segment.trim().split(/\s+/).filter(Boolean)
  let start = 0
  while (start < tokens.length && (SKIP_KEYWORDS.has(tokens[start]!.toLowerCase()) || ENV_ASSIGNMENT.test(tokens[start]!))) {
    start++
  }
  if (start >= tokens.length) return 0
  const name = commandName(tokens[start]!)
  const args = tokens.slice(start + 1)
  if (name === 'sleep' || name === 'start-sleep') return parseStartSleep(args)
  if (name === 'timeout') return parseWindowsTimeout(args)
  return 0
}

function sleepSeconds(command: string) {
  return stripQuoted(command)
    .split(SEGMENT_SPLIT)
    .reduce((total, segment) => total + segmentSleepSeconds(segment), 0)
}

function sleepPollingError(command: string, jobs: readonly Job[]) {
  if (!jobs.length) return undefined
  if (sleepSeconds(command) < MIN_POLL_SLEEP_SECONDS) return undefined
  const first = jobs[0]!
  const list = jobs.map(job => (job.label ? `- ${job.id} (${job.label})` : `- ${job.id}`)).join('\n')
  return `Refused to sleep while background jobs are running. Call job(action: "wait", id: "${first.id}") instead of polling with sleep.\nRunning jobs:\n${list}`
}

export { sleepPollingError, sleepSeconds }
