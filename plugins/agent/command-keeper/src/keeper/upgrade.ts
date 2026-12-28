import type { KeptCommand } from '../contract'
import type { Keeper } from '../keeper'
import { connectKeeper, placeOf, send } from '../wire'

async function adoptPrevious(home: string, keeper: Keeper, ended: KeptCommand[]) {
  const active = new Map<string, ReturnType<Keeper['adopt']>>()
  const ready = Promise.withResolvers<void>()
  const socket = await connectKeeper(placeOf(home, 1), report => {
    if (report.type === 'kept') {
      for (const command of report.commands) {
        const { id } = command
        if (command.code !== undefined) ended.push(command)
        else active.set(id, keeper.adopt(command, async () => {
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
}

export { adoptPrevious }
