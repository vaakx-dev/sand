import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { connect, type Socket } from 'node:net'
import { join } from 'node:path'
import { z } from 'zod'
import type { KeptCommand } from './contract'
import type { Capacity } from './slots'
import { capacityInput, launchInput, resourceInput } from './input'

export interface Place {
  path: string
  tokenFile: string
}

export interface Ticket extends Place {
  id: string
}

const VERSION = 2

const kept: z.ZodType<KeptCommand> = launchInput(z).omit({ argv: true, verbatim: true }).extend({
  pid: z.number().optional(),
  waiting: z.string().optional(),
  started: z.number(),
  output: z.object({ text: z.string(), start: z.number() }),
  code: z.number().optional(),
})

const order = z.discriminatedUnion('type', [
  z.object({ type: z.literal('acquire'), id: z.string(), token: z.string(), heavy: z.boolean(), resource: resourceInput(z) }),
  z.object({ type: z.literal('hello'), token: z.string(), capacity: capacityInput(z).optional() }),
  z.object({ type: z.literal('capacity'), capacity: capacityInput(z) }),
  z.object({ type: z.literal('start'), launch: launchInput(z) }),
  z.object({ type: z.literal('kept') }),
  z.object({ type: z.literal('stop'), id: z.string() }),
  z.object({ type: z.literal('hold') }),
])

const report = z.discriminatedUnion('type', [
  z.object({ type: z.literal('welcome'), foreground: z.number().optional(), active: z.array(z.string()).optional() }),
  z.object({ type: z.literal('foreground'), opened: z.string().optional(), count: z.number() }),
  z.object({ type: z.literal('waiting'), message: z.string() }),
  z.object({ type: z.literal('granted') }),
  z.object({ type: z.literal('started'), command: kept }),
  z.object({ type: z.literal('failed'), id: z.string(), error: z.string() }),
  z.object({ type: z.literal('output'), id: z.string(), text: z.string() }),
  z.object({ type: z.literal('exit'), id: z.string(), code: z.number() }),
  z.object({ type: z.literal('kept'), commands: z.array(kept) }),
])

export type Order = z.infer<typeof order>

export type Report = z.infer<typeof report>

const homeKey = (home: string) => createHash('sha256').update(home).digest('hex').slice(0, 16)

export const placeOf = (home: string, version = VERSION): Place => ({
  path: process.platform === 'win32' ? `\\\\.\\pipe\\sand-keeper-${version}-${homeKey(home)}` : join(home, `keeper-${version}.sock`),
  tokenFile: join(home, `keeper-${version}.token`),
})

const parsed = <T>(schema: z.ZodType<T>, line: string) => {
  try {
    return schema.safeParse(JSON.parse(line)).data
  } catch {
    return undefined
  }
}

const readLines = <T>(socket: Socket, schema: z.ZodType<T>, take: (message: T | undefined) => void) => {
  let partial = ''
  socket.setEncoding('utf8')
  socket.on('data', (chunk: string) => {
    const lines = (partial + chunk).split('\n')
    partial = lines.pop() ?? ''
    for (const line of lines) take(parsed(schema, line))
  })
}

export const readOrders = (socket: Socket, take: (order: Order | undefined) => void) => readLines(socket, order, take)

export const readReports = (socket: Socket, take: (report: Report | undefined) => void) => readLines(socket, report, take)

export const send = (socket: Socket, message: Order | Report) => void socket.write(`${JSON.stringify(message)}\n`)

const knock = (path: string, token: string, take: (report: Report) => void, capacity?: Capacity) =>
  new Promise<Socket | undefined>(resolve => {
    const socket = connect(path, () => send(socket, { type: 'hello', token, capacity }))
    const refused = () => resolve(undefined)
    socket.once('error', refused)
    socket.once('close', refused)
    readReports(socket, report => {
      if (report?.type !== 'welcome') return report && take(report)
      socket.off('error', refused)
      socket.off('close', refused)
      socket.on('error', () => {})
      take(report)
      resolve(socket)
    })
  })

export async function connectKeeper(place: Place, take: (report: Report) => void, capacity?: Capacity) {
  const token = await readFile(place.tokenFile, 'utf8').catch(() => undefined)
  if (token) return knock(place.path, token, take, capacity)
  return undefined
}
