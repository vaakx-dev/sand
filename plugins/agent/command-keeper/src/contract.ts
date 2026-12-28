import { request, type, wireEvent } from '@sand/host-hub/contract'
import { capacityInput, launchInput } from './input'
import type { OutputSnapshot } from './output'
import type { Ticket } from './wire'

export { foregroundLease, type RunForeground } from './foreground'
export { type Capacity, defaultSlots, heavyCommand } from './slots'
export { resourceInput } from './input'
export { Keeper } from './keeper'
export { outputTail, type OutputSnapshot, type OutputTail } from './output'

export interface CommandSpec {
  id: string
  command: string
  cwd: string
  conversation: string
  label: string
  origin?: string
  resource?: string
}

export interface Launch extends CommandSpec {
  argv: string[]
  verbatim: boolean
}

export interface KeptCommand extends CommandSpec {
  pid?: number
  waiting?: string
  started: number
  output: OutputSnapshot
  code?: number
}

export interface CommandHooks {
  started(command: KeptCommand): void
  output(id: string, text: string): void
  exit(id: string, code: number): void
}

export const commandCapacity = request('shell.command.capacity', { input: capacityInput, output: type<void>(), callers: 'runtime' })

export const commandPlace = request('shell.command.place', { input: z => z.object({}), output: type<Ticket>(), callers: 'runtime' })

export const commandStart = request('shell.command.start', { input: launchInput, output: type<void>(), callers: 'runtime' })

export const commandsKept = request('shell.commands.kept', { input: z => z.object({}), output: type<KeptCommand[]>(), callers: 'runtime' })

export const commandStop = request('shell.command.stop', { input: z => z.object({ id: z.string() }), output: type<void>(), callers: 'runtime' })

export const commandStarted = wireEvent<KeptCommand>('shell.command.started')

export const commandOutput = wireEvent<{ id: string; text: string }>('shell.command.output')

export const commandExit = wireEvent<{ id: string; code: number }>('shell.command.exit')

export const commandsHeld = wireEvent<void>('shell.commands.held')
