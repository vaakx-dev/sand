import type { KeptCommand } from '../contract'
import type { Keeper } from '../keeper'
import { connectKeeper, placeOf, previousVersions, send } from '../wire'

async function adoptPrevious(home: string, keeper: Keeper, ended: KeptCommand[]) {
  for (const version of previousVersions) {
    if (await adoptFrom(home, version, keeper, ended)) return
  }
}

async function adoptFrom(home: string, version: number, keeper: Keeper, ended: KeptCommand[]) {
  const active = new Map<string, ReturnType<Keeper['adopt']>>()
  const ready = Promise.withResolvers<void>()
  const socket = await connectKeeper(placeOf(home, version), report => {
    if (report.type === 'kept') {
      for (const command of report.commands) {
        const { id } = command
        if (command.code !== undefined) ended.push(command)
        else if (!command.pid) {
          if (socket) send(socket, { type: 'stop', id })
          ended.push({ ...command, code: -1 })
        } else active.set(id, keeper.adopt(command, async () => {
          if (socket) send(socket, { type: 'stop', id })
        }))
      }
      ready.resolve()
    }
    if (report.type === 'output') active.get(report.id)?.write(report.text)
    if (report.type === 'exit') {
      active.get(report.id)?.exit(report.code)
      active.delete(report.id)
    }
    if (!active.size && (report.type === 'kept' || report.type === 'exit')) socket?.end()
  })
  if (!socket) return
  socket.once('close', () => {
    for (const command of active.values()) command.exit(-1)
    ready.resolve()
  })
  send(socket, { type: 'kept' })
  await ready.promise
  return true
}

export { adoptPrevious }
