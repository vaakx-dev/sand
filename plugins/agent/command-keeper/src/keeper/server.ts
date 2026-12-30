import { rm, writeFile } from 'node:fs/promises'
import { createServer, type Socket } from 'node:net'
import { errorMessage } from '@sand/util'
import type { KeptCommand, Launch } from '../contract'
import { Keeper } from '../keeper'
import { type Order, type Place, placeOf, readOrders, type Report, send } from '../wire'
import { adoptPrevious } from './upgrade'

const RESTART_WAIT_MS = 10 * 60_000

export class Server {
  readonly #home: string
  readonly #place: Place
  readonly #done: () => void
  readonly #token = crypto.randomUUID()
  readonly #ended: KeptCommand[] = []
  readonly #server = createServer(socket => this.#greet(socket))
  readonly #keeper = new Keeper({
    started: command => this.#tell({ type: 'started', command }),
    output: (id, text) => this.#tell({ type: 'output', id, text }),
    exit: (last, code) => this.#exited(last, code),
  })
  readonly #foreground = new Map<Socket, () => void>()
  #client: Socket | undefined
  #restarting = true
  #quitting = false
  #restartTimer: Timer | undefined

  constructor(home: string, done: () => void) {
    this.#home = home
    this.#place = placeOf(home)
    this.#done = done
  }

  async listen() {
    await adoptPrevious(this.#home, this.#keeper, this.#ended)
    if (process.platform !== 'win32') await rm(this.#place.path, { force: true })
    await writeFile(this.#place.tokenFile, this.#token, { mode: 0o600 })
    const listening = Promise.withResolvers<void>()
    this.#server.once('error', listening.reject)
    this.#server.listen(this.#place.path, listening.resolve)
    await listening.promise
  }

  #tell(report: Report) {
    if (this.#client) send(this.#client, report)
  }

  #greet(socket: Socket) {
    socket.on('error', () => {})
    socket.on('close', () => this.#left(socket))
    readOrders(socket, order => {
      const release = this.#foreground.get(socket)
      if (release) return order?.type === 'release' ? release() : void socket.destroy()
      if (order?.type === 'acquire' && order.token === this.#token) return this.#acquire(socket, order)
      if (socket === this.#client && order) return this.#obey(order)
      if (order?.type === 'hello' && order.token === this.#token) return this.#welcome(socket)
      socket.destroy()
    })
  }

  async #acquire(socket: Socket, { id, owner, resource }: Extract<Order, { type: 'acquire' }>) {
    const controller = new AbortController()
    const closed = Promise.withResolvers<void>()
    socket.once('close', () => {
      controller.abort()
      closed.resolve()
    })
    this.#foreground.set(socket, closed.resolve)
    this.#tell({ type: 'foreground', opened: id, count: this.#foreground.size })
    try {
      await this.#keeper.foreground({ owner, resource, signal: controller.signal }, () => {
        send(socket, { type: 'granted' })
        return closed.promise
      })
    } catch (error) {
      if (!controller.signal.aborted) send(socket, { type: 'failed', id, error: errorMessage(error) })
    } finally {
      socket.end()
      this.#foreground.delete(socket)
      this.#tell({ type: 'foreground', count: this.#foreground.size })
      this.#settle()
    }
  }

  #welcome(socket: Socket) {
    this.#client?.destroy()
    this.#client = socket
    this.#restarting = false
    clearTimeout(this.#restartTimer)
    send(socket, { type: 'welcome', foreground: this.#foreground.size, active: this.#keeper.active() })
  }

  #obey(order: Order) {
    switch (order.type) {
      case 'start':
        return this.#start(order.launch)
      case 'kept':
        return this.#tell({ type: 'kept', commands: [...this.#keeper.kept(), ...this.#ended.splice(0)] })
      case 'stop':
        return void this.#keeper.stop(order.id)
      case 'hold':
        this.#restarting = true
        return
      case 'hello':
        return
    }
  }

  #start(launch: Launch) {
    try {
      this.#keeper.start(launch)
    } catch (error) {
      this.#tell({ type: 'failed', id: launch.id, error: errorMessage(error) })
    }
  }

  #exited(command: KeptCommand, code: number) {
    if (this.#client) return this.#tell({ type: 'exit', id: command.id, code })
    this.#ended.push({ ...command, code })
    this.#settle()
  }

  #left(socket: Socket) {
    if (socket !== this.#client) return
    this.#client = undefined
    if (this.#restarting) this.#restartTimer = setTimeout(() => void this.#quit(), RESTART_WAIT_MS)
    this.#settle()
  }

  #settle() {
    if (this.#client) return
    if (this.#restarting && (this.#foreground.size || this.#keeper.active().length || this.#ended.length)) return
    void this.#quit()
  }

  async #quit() {
    if (this.#quitting) return
    this.#quitting = true
    this.#server.close()
    for (const socket of this.#foreground.keys()) socket.destroy()
    await Promise.all([this.#keeper.close(), rm(this.#place.tokenFile, { force: true })])
    this.#done()
  }
}
