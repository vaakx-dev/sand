import {
  type Capacity,
  commandCapacity,
  commandExit,
  commandOutput,
  commandPlace,
  commandsHeld,
  commandsKept,
  commandStart,
  commandStarted,
  commandStop,
  type CommandHooks,
  type CommandSpec,
  foregroundLease,
  Keeper,
  type KeptCommand,
  type Launch,
  type RunForeground,
} from '@sand/command-keeper/contract'
import type { HostChannel } from '@sand/host-runtimes/contract'
import { joinDisposers } from '@sand/util'
import type { Dispose } from 'drydock'
import type { ShellProcess } from './contract'

interface Keeping {
  foreground: RunForeground
  start(launch: Launch): Promise<void>
  kept(): Promise<KeptCommand[]>
  stop(id: string): Promise<void>
  outlives(): boolean
  close: Dispose
}

export type OpenKeeping = (hooks: CommandHooks, capacity: Capacity, report: CommandsOptions['report']) => Keeping

interface Followed {
  onText(text: string): void
  onWait?: (message: string) => void
  waiting?: boolean
  exited: PromiseWithResolvers<number>
  untrack?: Dispose
}

interface CommandsOptions {
  capacity: Capacity
  keeping: OpenKeeping
  track(command: CommandSpec, pid: number): Dispose | undefined
  report(error: unknown): void
}

export const hostKeeping =
  (channel: HostChannel): OpenKeeping =>
  (hooks, capacity, report) => {
    const configured = channel.call(commandCapacity, capacity)
    configured.catch(report)
    let held = false
    return {
      foreground: async (request, run) => {
        await configured
        return foregroundLease(await channel.call(commandPlace, {}), request, run)
      },
      start: launch => configured.then(() => channel.call(commandStart, launch)),
      kept: () => configured.then(() => channel.call(commandsKept, {})),
      stop: id => configured.then(() => channel.call(commandStop, { id })),
      outlives: () => held,
      close: joinDisposers(
        channel.on(commandStarted, hooks.started),
        channel.on(commandOutput, ({ id, text }) => hooks.output(id, text)),
        channel.on(commandExit, ({ id, code }) => hooks.exit(id, code)),
        channel.on(commandsHeld, () => {
          held = true
        }),
      ),
    }
  }

export const localKeeping: OpenKeeping = (hooks, capacity) => {
  const keeper = new Keeper({ ...hooks, exit: ({ id }, code) => hooks.exit(id, code) }, capacity)
  return {
    foreground: keeper.foreground,
    start: async launch => keeper.start(launch),
    kept: async () => keeper.kept(),
    stop: id => keeper.stop(id),
    outlives: () => false,
    close: () => void keeper.close(),
  }
}

export const createCommands = ({ capacity, keeping: open, track, report }: CommandsOptions) => {
  const followed = new Map<string, Followed>()
  const finders = new Set<(command: KeptCommand) => void>()

  const ended = (id: string, code: number) => {
    const command = followed.get(id)
    followed.delete(id)
    command?.untrack?.()
    command?.exited.resolve(code)
  }

  function update(current: Followed, command: KeptCommand) {
    if (current.waiting || command.waiting) current.onWait?.(command.waiting ?? '')
    current.waiting = !!command.waiting
    if (command.pid && !current.untrack) current.untrack = track(command, command.pid)
  }

  const keeping = open({
    started: command => {
      const current = followed.get(command.id)
      if (!current) {
        for (const found of finders) found(command)
        return
      }
      update(current, command)
    },
    output: (id, text) => followed.get(id)?.onText(text),
    exit: ended,
  }, capacity, report)

  const follow = (id: string, onText: (text: string) => void, onWait?: (message: string) => void) => {
    const command: Followed = { onText, onWait, exited: Promise.withResolvers<number>() }
    followed.set(id, command)
    return command
  }

  const processOf = (id: string, command: Followed): ShellProcess => ({ exited: command.exited.promise, kill: () => keeping.stop(id) })

  return {
    foreground: keeping.foreground,
    start(launch: Launch, onText: (text: string) => void, onWait?: (message: string) => void) {
      const command = follow(launch.id, onText, onWait)
      keeping.start(launch).catch((error: unknown) => {
        followed.delete(launch.id)
        command.exited.reject(error)
      })
      return processOf(launch.id, command)
    },
    attach(kept: KeptCommand, onText: (text: string) => void, onWait?: (message: string) => void) {
      const command = follow(kept.id, onText, onWait)
      if (kept.code !== undefined) ended(kept.id, kept.code)
      else update(command, kept)
      return processOf(kept.id, command)
    },
    follow(found: (command: KeptCommand) => void) {
      finders.add(found)
      keeping
        .kept()
        .then(commands => commands.filter(command => finders.has(found) && !followed.has(command.id)).forEach(found))
        .catch(report)
      return () => void finders.delete(found)
    },
    outlives: keeping.outlives,
    close: keeping.close,
  }
}

export type Commands = ReturnType<typeof createCommands>
