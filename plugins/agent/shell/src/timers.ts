const PYTHON = /^(?:py|python(?:\d+(?:\.\d+)?)?)$/
const STRINGS = /'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g
const CLOCK_CALL = /^(?:print|log|warn|exit|now|time|today|datetime|date|timedelta|timezone|ZoneInfo|replace|combine|astimezone|fromisoformat|strptime|strftime|isoformat|timestamp|total_seconds|int|float|round|max|min|abs|ceil|floor|Date|parse|getTime|setHours|toISOString|Promise|resolve|then|function|if|while|for|sleep|sleepSync|setTimeout|setInterval)$/

function inlineSource(args: string[], flag: string) {
  for (const [index, arg] of args.entries()) {
    if (arg === flag || (flag === '-e' && arg === '--eval')) return args[index + 1]
    if (flag === '-e' && arg.startsWith('--eval=')) return arg.slice(7) || args[index + 1]
    if (!arg.startsWith('-') || arg === '--' || arg === '-m') break
  }
  return undefined
}

function timerArgument(source: string, offset: number, index: number) {
  let depth = 0
  let start = offset
  for (let i = offset; i < source.length; i++) {
    const char = source[i]!
    if (!depth && (char === ',' || char === ')')) {
      if (index === 0) return source.slice(start, i).trim()
      if (char === ')') break
      index--
      start = i + 1
    }
    if ('([{'.includes(char)) depth++
    if (')]}'.includes(char)) depth--
  }
  return ''
}

function timerDuration(argument: string, source: string) {
  let value = argument
  if (/^[a-z_]\w*$/i.test(argument)) {
    for (const [, name, assigned] of source.matchAll(/\b(\w+)\s*=\s*([^;\n]+)/g)) {
      if (name === argument) value = assigned!
    }
  }
  const factors = value.replaceAll('_', '').split('*').map(Number)
  const duration = factors.reduce((product, factor) => product * factor, 1)
  return Number.isFinite(duration) ? duration : Infinity
}

function inlineSleepSeconds(name: string, args: string[]) {
  const python = PYTHON.test(name)
  if (!python && name !== 'node' && name !== 'bun') return 0
  const source = inlineSource(args, python ? '-c' : '-e')?.replace(STRINGS, '')
  if (!source) return 0
  const timer = python ? /\b(?:time\.|asyncio\.)?sleep\s*\(/g : /\b(?:Bun\.sleep(?:Sync)?|setTimeout|setInterval)\s*\(/g
  let seconds = 0
  for (const match of source.matchAll(timer)) {
    const argument = timerArgument(source, match.index + match[0].length, match[0].startsWith('set') ? 1 : 0)
    if (!argument) continue
    seconds += timerDuration(argument, source.slice(0, match.index)) / (python ? 1 : 1000)
  }
  if (!seconds) return 0
  for (const [, call] of source.matchAll(/\b(\w+)\s*\(/g)) {
    if (!CLOCK_CALL.test(call!)) return 0
  }
  return /\b(?:while|for)\b/.test(source) ? Infinity : seconds
}

export { inlineSleepSeconds }
