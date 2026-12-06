const LOW_CPU_PARALLEL = '--parallel=2'

const isParallelFlag = (arg: string) => arg === '--parallel' || arg.startsWith('--parallel=')

function lowCpu(env: Record<string, string | undefined> = process.env) {
  return env.SAND_AGENT === '1' && !env.GITHUB_ACTIONS && env.SAND_FULL_CPU !== '1'
}

function commandFor(kind: string, args: string[], env: Record<string, string | undefined> = process.env) {
  const throttled = lowCpu(env)
  if (kind === 'tsrs') {
    return [process.execPath, 'x', 'tsrs', ...(throttled ? ['--singleThreaded'] : []), ...args]
  }
  if (kind === 'test') {
    if (!throttled) return [process.execPath, 'test', ...args]
    const hasParallel = args.some(isParallelFlag)
    const normalized = args.map(arg => (isParallelFlag(arg) ? LOW_CPU_PARALLEL : arg))
    return [process.execPath, 'test', ...(hasParallel ? normalized : [LOW_CPU_PARALLEL, ...normalized])]
  }
  throw new Error(`Unknown check command: ${kind}`)
}

if (import.meta.main) {
  const [kind = '', ...args] = process.argv.slice(2)
  const child = Bun.spawn(commandFor(kind, args), { stdin: 'inherit', stdout: 'inherit', stderr: 'inherit' })
  process.exit(await child.exited)
}

export { commandFor, lowCpu }
