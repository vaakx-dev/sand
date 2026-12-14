import { runtimeEnv, withSafe } from '@sand/boot'
import { randomSecret } from '@sand/util/fs'
import type { Subprocess } from 'bun'
import type { Socket } from 'node:net'
import { constants, homedir, setPriority } from 'node:os'
import type { FailedPlugin, HostMessage, RuntimeActivity, RuntimeState } from './contract'
import { type ReattachInfo, sendPipe } from './pipe'

function setNormalPriority(pid: number) {
  try {
    setPriority(pid, constants.priority.PRIORITY_NORMAL)
  } catch {}
}

export interface Child {
  readonly id: string
  readonly pid: number
  readonly secret: string
  readonly proc?: Subprocess
  readonly safe: boolean
  socket?: Socket
  url: string
  failed: FailedPlugin[]
  state: RuntimeState
  activity: RuntimeActivity
  drained: boolean
}

export const spawnRuntime = (main: string, home: string, safe: boolean, detached: boolean): Child => {
  const id = Bun.randomUUIDv7()
  const secret = randomSecret(24)
  const proc = Bun.spawn([process.execPath, main, 'runtime'], {
    cwd: homedir(),
    env: withSafe({ ...process.env, SAND_HOME: home, [runtimeEnv.id]: id, [runtimeEnv.secret]: secret }, safe),
    stdin: 'ignore',
    stdout: 'inherit',
    stderr: 'inherit',
    detached,
    windowsHide: true,
  })
  if (detached) proc.unref()
  setNormalPriority(proc.pid)
  return {
    id,
    pid: proc.pid,
    secret,
    proc,
    safe,
    url: '',
    failed: [],
    state: 'ready',
    activity: { sessions: [] },
    drained: false,
  }
}

export const adoptedChild = ({ id, pid, url, secret, activity }: ReattachInfo, socket: Socket): Child => ({
  id,
  pid,
  secret,
  safe: false,
  socket,
  url,
  failed: [],
  state: 'draining',
  activity,
  drained: false,
})

export const sendTo = (child: Child, message: HostMessage) => sendPipe(child.socket, message)
