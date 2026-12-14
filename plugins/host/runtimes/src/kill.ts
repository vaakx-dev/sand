import { sendTo, type Child } from './spawn'

const grace = 5_000

const windows = process.platform === 'win32'

const pidAlive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const killPid = (pid: number, signal: NodeJS.Signals) => {
  try {
    process.kill(pid, signal)
  } catch {}
}

export const running = (child: Child) => (child.proc ? child.proc.exitCode === null && child.proc.signalCode === null : pidAlive(child.pid))

export const forceKill = (child: Child) => {
  if (!running(child)) return
  if (child.proc) child.proc.kill('SIGKILL')
  else killPid(child.pid, 'SIGKILL')
}

const askStop = (child: Child, posixSignal: NodeJS.Signals) => {
  if (!running(child)) return
  const sent = sendTo(child, { type: 'stop' })
  if (!sent && !windows) {
    if (child.proc) child.proc.kill(posixSignal)
    else killPid(child.pid, posixSignal)
  }
}

const waitAdoptedExit = (child: Child) =>
  new Promise<void>(resolve => {
    if (!running(child)) return resolve()
    const check = () => {
      if (running(child)) return
      clearInterval(poll)
      resolve()
    }
    const poll = setInterval(check, 50)
    child.socket?.once('close', check)
  })

export const terminate = (child: Child) => {
  if (!running(child)) return
  askStop(child, 'SIGTERM')
  const timer = setTimeout(() => forceKill(child), grace)
  const done = child.proc ? child.proc.exited : waitAdoptedExit(child)
  void done.then(() => clearTimeout(timer))
}

export const stopAll = async (children: Child[]) => {
  for (const child of children) askStop(child, 'SIGINT')
  let timer: Timer | undefined
  const late = new Promise<void>(resolve => {
    timer = setTimeout(resolve, grace)
  })
  await Promise.race([Promise.all(children.map(child => (child.proc ? child.proc.exited : waitAdoptedExit(child)))), late])
  clearTimeout(timer)
  for (const child of children) forceKill(child)
}
