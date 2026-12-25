import type { Job } from '@sand/jobs/contract'
import { inlineSleepSeconds } from './timers'

const MIN_POLL_SLEEP_SECONDS = 10

const UNIT_SECONDS: Record<string, number> = {
  '': 1,
  s: 1,
  m: 60,
  h: 3600,
  d: 86_400,
}

const CI_REMINDER = 'Use pr_checks with target: "run:<id>", a workflow run URL, PR, branch, tag or commit. If not loaded, call find_tools("github").'

const PREFIX = /^(?:then|do|else|elif|if|time|!|exec|command|env)$|^[a-z_][a-z0-9_]*=|^\$[\w:]+\s*=$/i
const LOOP = /^(?:for|foreach(?:-object)?|while|until|do)$/i
const CI_ENDPOINT = /\/(?:actions\/runs|actions\/workflows\/[^/]+\/runs|check-runs|statuses|commits\/[^/]+\/status)(?:[/?#]|$)/i

function* segments(command: string) {
  const line = command.replace(/[\\`]\r?\n/g, ' ')
  const tokens = line.matchAll(/#[^\r\n]*|\$[\w:]+[ \t]*=|'[^']*'|"(?:\\.|[^"\\])*"|\[(?:system\.)?threading\.thread\]::sleep\s*\([^)]*\)|(?:\{[\w.,:-]+\}|[^\s;|&(){}'"])+|[;|&(){}\r\n]/gi)
  let words: string[] = []
  for (const [token] of tokens) {
    if (token.startsWith('#')) continue
    if (/^[;|&(){}\r\n]$/.test(token)) {
      if (words.length) yield words
      words = []
      if (token === '}') yield [token]
      continue
    }
    words.push(/^['"]/.test(token) ? token.slice(1, -1) : token)
  }
  if (words.length) yield words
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

function segmentSleepSeconds(name: string, args: string[]) {
  if (name === 'sleep' || name === 'start-sleep') {
    if (args.some(arg => arg.startsWith('$'))) return Infinity
    return parseStartSleep(args)
  }
  if (name === 'timeout') return parseWindowsTimeout(args)
  const thread = /^\[(?:system\.)?threading\.thread\]::sleep\s*\((.*)\)$/.exec(name)
  if (thread) {
    const ms = Number(thread[1])
    return Number.isFinite(ms) ? ms / 1000 : Infinity
  }
  return inlineSleepSeconds(name, args)
}

function githubWait(args: string[]) {
  let start = 0
  if (args[0] === '-R' || args[0] === '--repo') start = 2
  if (/^(?:-R|--repo)=/.test(args[0] ?? '')) start = 1
  const group = args[start]
  const action = args[start + 1]
  if (group === 'run' && action === 'watch') return 'watch'
  if (group === 'pr' && action === 'checks' && args.some(arg => arg === '-w' || arg === '--watch' || arg === '--watch=true')) return 'watch'
  if (group === 'run' || group === 'pr' || (group === 'workflow' && action === 'run')) return 'inspect'
  if (group === 'api' && args.some(arg => CI_ENDPOINT.test(arg))) return 'inspect'
  return undefined
}

function polling(command: string) {
  let seconds = 0
  const loops: string[] = []
  let afterDo = false
  let push = false
  let ci = false
  let waits = false
  let work = false
  let sleepLoop = false
  for (const words of segments(command)) {
    let start = 0
    while (start < words.length) {
      const word = words[start]!
      const keyword = word.toLowerCase()
      if (LOOP.test(word) && !(keyword === 'do' && loops.length) && !afterDo) loops.push(keyword)
      else if (!PREFIX.test(word)) break
      start++
    }
    const name = commandName(words[start] ?? '')
    const args = words.slice(start + 1)
    afterDo = (name === 'done' || name === '}') && loops.pop() === 'do'
    if (name === 'git' && args[0] === 'push') push = true
    const duration = segmentSleepSeconds(name, args)
    if (duration > 0) {
      seconds += duration
      if (loops.length) sleepLoop = true
    } else if (name && !/^(?:cd|echo|printf|write-output|write-host|date|done|}|sleep|start-sleep)$/.test(name) && !words[0]?.startsWith('$')) {
      work = true
    }
    if (name !== 'gh') continue
    const mode = githubWait(args)
    if (!mode) continue
    ci = true
    if (loops.length || mode === 'watch') waits = true
  }
  return { seconds, sleepLoop, work, referencesCI: ci || push, waits: waits || (ci && seconds >= MIN_POLL_SLEEP_SECONDS) }
}

function sleepSeconds(command: string) {
  return polling(command).seconds
}

function sleepPollingError(command: string, jobs: readonly Job[]) {
  const { seconds, waits, sleepLoop, work } = polling(command)
  if (waits) return `Refused to poll or watch GitHub CI. ${CI_REMINDER}`
  if (!sleepLoop && seconds < MIN_POLL_SLEEP_SECONDS) return undefined
  const running = jobs.filter(job => job.status === 'running')
  const first = running[0]
  if (!first) {
    if (work && !sleepLoop) return undefined
    return 'Refused to wait in a shell. Use schedule_add_routine with at or in_minutes for a later task, job_wait for a job, agent_wait for an agent, or pr_checks for CI.'
  }
  const list = running.map(job => (job.label ? `- ${job.id} (${job.label})` : `- ${job.id}`)).join('\n')
  return `Refused to sleep while background jobs are running. Call job_wait(id: "${first.id}") instead of polling with sleep.\nRunning jobs:\n${list}`
}

export { CI_REMINDER, polling, sleepPollingError, sleepSeconds }
