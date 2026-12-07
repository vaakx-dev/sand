const LOW_CPU_PARALLEL = '--parallel=2'

interface StaticCheck {
  name: string
  command: string[]
}

interface StaticResult {
  name: string
  code: number
  stdout: string
  stderr: string
}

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

function staticCommands(env: Record<string, string | undefined> = process.env): StaticCheck[] {
  return [
    { name: 'tsrs', command: commandFor('tsrs', ['--noEmit'], env) },
    { name: 'vrui-check', command: [process.execPath, '--bun', 'vrui-check'] },
    { name: 'deps', command: [process.execPath, 'scripts/deps.ts'] },
    { name: 'comments', command: [process.execPath, 'scripts/comments.ts'] },
  ]
}

async function runStaticCheck({ name, command }: StaticCheck): Promise<StaticResult> {
  const child = Bun.spawn(command, { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  return { name, code, stdout, stderr }
}

function writeChunk(stream: NodeJS.WriteStream, text: string) {
  if (!text) return
  stream.write(text.endsWith('\n') ? text : `${text}\n`)
}

function reportStatic(results: StaticResult[]) {
  for (const { name, code, stdout, stderr } of results) {
    if (code !== 0) process.stderr.write(`[${name}] failed (exit ${code})\n`)
    writeChunk(process.stdout, stdout)
    writeChunk(process.stderr, stderr)
  }
}

async function runStatic(env: Record<string, string | undefined> = process.env) {
  const results = await Promise.all(staticCommands(env).map(runStaticCheck))
  reportStatic(results)
  return results.some(result => result.code !== 0) ? 1 : 0
}

if (import.meta.main) {
  const [kind = '', ...args] = process.argv.slice(2)
  if (kind === 'static') process.exit(await runStatic())
  const child = Bun.spawn(commandFor(kind, args), { stdin: 'inherit', stdout: 'inherit', stderr: 'inherit' })
  process.exit(await child.exited)
}

export { commandFor, lowCpu, runStatic, staticCommands }
