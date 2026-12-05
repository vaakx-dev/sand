import { request, schema, type, wireEvent } from '@sand/host-hub/contract'
import { type LastRun, type Missed, systemZone, type When } from '@sand/schedules/contract'
import type { z } from 'zod'

export interface Routine {
  id: string
  bot: string
  name: string
  instructions: string
  job?: string
  check?: string
  fresh?: boolean
  when: When
  missed: Missed
  paused: boolean
  next?: number
  last?: LastRun
}

export const routinesChangeWire = wireEvent<[bot: string, routines: Routine[]]>('routines.change')

const callers = 'any'

const bot = schema(z => z.string().optional().describe('Default: you'))

const routine = schema(z => z.string().describe('The routine id from routine_list'))

export const newRoutine = schema(z =>
  z.object({
    bot: bot(z),
    name: z.string().trim().min(1).max(60).describe('Short name the user sees'),
    instructions: z.string().trim().min(1).describe('What to do when due'),
    job: z.string().optional().describe('Job id, if part of a job'),
    at: z.string().optional().describe('Once, at a local time like 2026-11-04 18:00'),
    in_minutes: z.number().int().min(1).optional().describe('Once, this many minutes from now'),
    repeat: z.string().optional().describe('Cron in local time, like "0 9 * * 1-5"'),
    zone: z.string().optional().describe(`Default: ${systemZone()}`),
    if_missed: z.enum(['run', 'skip']).optional().describe('If sand was off when due (default run)'),
    check: z.string().trim().min(1).optional().describe('Shell command run first, free; fires only if it exits 0 and prints something, which you get'),
    fresh: z.boolean().optional().describe('Run with the earlier chat left out, so it stays small'),
  }),
)

export type NewRoutine = z.output<ReturnType<typeof newRoutine>>

export const routineList = request('routine.list', { input: z => z.object({ bot: bot(z) }), output: type<Routine[]>(), callers })
export const routineCreate = request('routine.create', { input: newRoutine, output: type<Routine>(), callers })
export const routinePause = request('routine.pause', { input: z => z.object({ routine: routine(z), paused: z.boolean() }), output: type<Routine>(), callers })
export const routineRetry = request('routine.retry', { input: z => z.object({ routine: routine(z) }), output: type<Routine>(), callers })
export const routineDelete = request('routine.delete', { input: z => z.object({ routine: routine(z) }), output: type<boolean>(), callers })
