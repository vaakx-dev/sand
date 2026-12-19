import { accessOf, callerOf, runtimeEnv } from '@sand/boot'
import { cli, coreProblems } from '@sand/config/contract'
import { connectionLog } from '@sand/host-hub/contract'
import { definePlugin } from 'drydock'
import type { Socket } from 'node:net'
import { hostChannel, runtime as runtimeService, runtimesReload, type HostMessage, type Runtime, type RuntimeMessage } from '../contract'
import { connectPipe, sendPipe } from '../pipe'
import { createActivity } from './activity'
import { createHostChannel } from './channel'
import { createDrain } from './drain'
import { exitOnSignals, guardCrashes } from './guard'
import { createOwnership } from './ownership'

const id = process.env[runtimeEnv.id]
const secret = process.env[runtimeEnv.secret]
delete process.env[runtimeEnv.secret]

const LOOP_SAMPLE_MS = 1000
const LOOP_WARNING_MS = 2000
const INITIAL_CONNECT_TIMEOUT_MS = 10_000
const INITIAL_POLL_MS = 50
const REATTACH_POLL_MS = 200
const DEFAULT_REATTACH_TIMEOUT_MS = 60_000

const reattachTimeoutMs = () => {
  const fromEnv = Number(process.env.SAND_REATTACH_TIMEOUT_MS)
  return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : DEFAULT_REATTACH_TIMEOUT_MS
}

export default definePlugin({
  name: 'runtime-link',
  description: 'Links this runtime to the host that started it: readiness, activity, draining and which chats it owns',
  inject: { cli },
  apply(ctx) {
    exitOnSignals(ctx)
    if (!id || !secret) return

    const boot = performance.now()
    guardCrashes(ctx)
    ctx.effect(() => {
      let previous = performance.now()
      const timer = setInterval(() => {
        const now = performance.now()
        const lagMs = Math.round(now - previous - LOOP_SAMPLE_MS)
        previous = now
        if (lagMs >= LOOP_WARNING_MS) connectionLog('runtime.loop.lag', { runtime: id, pid: process.pid, lagMs })
      }, LOOP_SAMPLE_MS)
      return () => clearInterval(timer)
    })
    const home = ctx.cli.home
    const pending: RuntimeMessage[] = []
    let socket: Socket | undefined
    let connectedOnce = false
    let ready = false
    let listened = false
    let listeningUrl = ''
    let detachedDrain = false
    let stopped = false
    let reattaching = false
    let attempts = 0
    let reconnectTimer: Timer | undefined
    let reattachDeadline: Timer | undefined

    const stopReconnect = () => {
      reattaching = false
      clearTimeout(reconnectTimer)
      reconnectTimer = undefined
      clearTimeout(reattachDeadline)
      reattachDeadline = undefined
    }

    const send = (message: RuntimeMessage) => {
      if (socket && !socket.destroyed) return void sendPipe(socket, message)
      if (!connectedOnce && !stopped && !detachedDrain) pending.push(message)
    }

    ctx.effect(() => {
      const timer = setTimeout(async () => {
        await ctx.settled()
        if (listened) return
        send({ type: 'failed', failed: coreProblems(ctx) })
      })
      return () => clearTimeout(timer)
    })

    const activity = createActivity(ctx, current => {
      if (ready) send({ type: 'activity', activity: current })
      drain.check()
    })
    const drain = createDrain(ctx, { idle: activity.idle, pending: activity.pending, send })
    const ownership = createOwnership(ctx)
    const host = createHostChannel(send)
    ctx.effect(() => host.close)
    ctx.provide(hostChannel, host.channel)

    const onHostMessage = (message: HostMessage) => {
      if (message.type === 'ping') return send({ type: 'pong', sequence: message.sequence })
      host.receive(message)
      if (message.type === 'promote') ownership.promote(message.held)
      if (message.type === 'hold') ownership.hold(message.sessions)
      if (message.type === 'drain') {
        if (message.detach) detachedDrain = true
        ownership.drain()
        drain.start()
      }
      if (message.type === 'release') ownership.release(message.sessions)
      if (message.type === 'stop') {
        stopped = true
        stopReconnect()
        socket?.destroy()
        ctx.cli.exit(0)
      }
    }

    const tryReattach = async () => {
      if (!reattaching || stopped || drain.done()) return
      attempts++
      if (attempts === 1 || attempts % 25 === 0) connectionLog('pipe.reattach.attempt', { runtime: id, attempts })
      const connected = await connectPipe(
        home,
        token => ({
          type: 'reattach',
          token,
          id,
          pid: process.pid,
          url: listeningUrl,
          secret,
          activity: activity.activity(),
        }),
        { message: onHostMessage, close: onPipeClose },
      )
      if (!reattaching || stopped || drain.done()) {
        connected?.destroy()
        return
      }
      if (!connected) {
        reconnectTimer = setTimeout(() => void tryReattach(), REATTACH_POLL_MS)
        return
      }
      stopReconnect()
      connectionLog('pipe.reattach.connected', { runtime: id, attempts })
      detachedDrain = false
      socket = connected
      activity.flush()
    }

    const startReattach = () => {
      if (reattaching || stopped || drain.done()) return
      reattaching = true
      attempts = 0
      reattachDeadline = setTimeout(() => {
        connectionLog('pipe.reattach.timeout', { runtime: id, attempts })
        stopReconnect()
      }, reattachTimeoutMs())
      reconnectTimer = setTimeout(() => void tryReattach(), REATTACH_POLL_MS)
    }

    const onPipeClose = () => {
      socket = undefined
      if (stopped || drain.done()) return
      if (!detachedDrain) {
        connectionLog('pipe.host.lost', { runtime: id, pid: process.pid })
        return ctx.cli.exit(0)
      }
      startReattach()
    }

    const connectInitial = async () => {
      const deadline = Date.now() + INITIAL_CONNECT_TIMEOUT_MS
      while (!stopped && Date.now() < deadline) {
        const connected = await connectPipe(
          home,
          token => ({ type: 'hello', token, id, pid: process.pid }),
          { message: onHostMessage, close: onPipeClose },
        )
        if (stopped) {
          connected?.destroy()
          return
        }
        if (connected) {
          connectedOnce = true
          socket = connected
          for (const queued of pending.splice(0)) sendPipe(connected, queued)
          return
        }
        await Bun.sleep(INITIAL_POLL_MS)
      }
      if (!stopped) {
        connectionLog('pipe.connect.timeout', { runtime: id, pid: process.pid })
        ctx.cli.exit(1)
      }
    }

    ctx.effect(() => {
      void connectInitial()
      return () => {
        stopped = true
        stopReconnect()
        socket?.destroy()
        socket = undefined
      }
    })

    const runtime: Runtime = {
      id,
      access: request => accessOf(new URL(request.url), secret),
      caller: request => callerOf(new URL(request.url), secret),
      listening: url => {
        listened = true
        listeningUrl = url
        setTimeout(async () => {
          await ctx.settled()
          const durationMs = Math.round(performance.now() - boot)
          if (durationMs >= 200) connectionLog('runtime.slow', { phase: 'boot.plugins', durationMs })
          ready = true
          send({ type: 'ready', url, failed: coreProblems(ctx) })
          activity.flush()
        })
      },
      swap: () => host.channel.call(runtimesReload, {}),
      handed: session => send({ type: 'handed', sessions: [session] }),
      owns: ownership.owns,
    }
    ctx.provide(runtimeService, runtime)
  },
})
