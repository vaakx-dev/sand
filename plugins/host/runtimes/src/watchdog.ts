import { connectionLog } from '@sand/host-hub/contract'
import { sendTo, type Child } from './spawn'

const HEARTBEAT_MS = 5000
const MISSED_LIMIT = 3

export function watchRuntime(child: Child, fence: () => void, intervalMs = HEARTBEAT_MS) {
  let sequence = 0
  let acknowledged = 0
  let lastPong: string | null = null
  let lastActivity = new Date().toISOString()
  let lastRpc: string | null = null

  function tick() {
    const missed = sequence - acknowledged
    if (missed < MISSED_LIMIT) {
      sendTo(child, { type: 'ping', sequence: ++sequence })
      return
    }
    connectionLog('runtime.watchdog.timeout', {
      runtime: child.id, pid: child.pid, missed, intervalMs, lastPong, lastRpc, lastActivity, sessions: child.activity.sessions.length,
    })
    fence()
  }

  tick()
  const timer = setInterval(tick, intervalMs)
  return {
    pong(reply: number) {
      if (reply !== sequence) return
      acknowledged = reply
      lastPong = new Date().toISOString()
    },
    activity() {
      lastActivity = new Date().toISOString()
    },
    rpc() {
      lastRpc = new Date().toISOString()
    },
    stop: () => clearInterval(timer),
  }
}
