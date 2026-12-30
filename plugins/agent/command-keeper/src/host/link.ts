import type { Socket } from 'node:net'
import { constants, homedir, setPriority } from 'node:os'
import { join } from 'node:path'
import type { CommandHooks, KeptCommand, Launch } from '../contract'
import { connectKeeper, type Place, placeOf, previousVersions, type Report, send } from '../wire'

const KEEPER_MAIN = join(import.meta.dir, '..', 'keeper', 'main.ts')
const LOST_CODE = -1
const HANDSHAKE_MS = 30_000
const IDLE_MS = 1_000

const firstLine = async (stream: ReadableStream<Uint8Array>) => {
  const reader = stream.getReader()
  const { value } = await reader.read()
  await reader.cancel()
  return new TextDecoder().decode(value).trim()
}

const launchKeeper = async (home: string) => {
  const keeper = Bun.spawn([process.execPath, KEEPER_MAIN, home], {
    cwd: homedir(),
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'inherit',
    detached: true,
    windowsHide: true,
  })
  try {
    setPriority(keeper.pid, constants.priority.PRIORITY_BELOW_NORMAL)
  } catch {}
  keeper.unref()
  if ((await firstLine(keeper.stdout)) !== 'ready') throw new Error(`sand couldn't start the keeper of background commands (exit code ${await keeper.exited})`)
}

export class Link {
  readonly #home: string
  readonly #place: Place
  readonly #hooks: CommandHooks
  readonly #running = new Set<string>()
  readonly #starting = new Map<string, PromiseWithResolvers<void> & { sent: boolean }>()
  readonly #listing: PromiseWithResolvers<KeptCommand[]>[] = []
  #idle?: Timer
  #foreground = 0
  readonly #opening = new Map<string, Timer>()
  #connection: Promise<Socket | undefined> | undefined
  #socket: Socket | undefined

  constructor(home: string, hooks: CommandHooks) {
    this.#home = home
    this.#place = placeOf(home)
    this.#hooks = hooks
  }

  async place() {
    await this.#ensured()
    const id = crypto.randomUUID()
    this.#opening.set(id, setTimeout(() => {
      this.#opening.delete(id)
      this.#closeIdle()
    }, HANDSHAKE_MS))
    return { ...this.#place, id }
  }

  async start(launch: Launch) {
    if (this.#starting.has(launch.id) || this.#running.has(launch.id)) throw new Error(`Command ${launch.id} is already running`)
    const started = { ...Promise.withResolvers<void>(), sent: false }
    this.#starting.set(launch.id, started)
    this.#ensured().then(socket => {
      if (this.#starting.get(launch.id) !== started) return this.#closeIdle()
      send(socket, { type: 'start', launch })
      started.sent = true
    }).catch(error => {
      this.#starting.delete(launch.id)
      started.reject(error)
    })
    return started.promise
  }

  async kept() {
    const socket = await this.#connected()
    if (!socket) {
      const previous = await Promise.all(previousVersions.map(version => Bun.file(placeOf(this.#home, version).tokenFile).exists()))
      if (!previous.some(Boolean)) return []
    }
    const active = socket ?? await this.#ensured()
    const listed = Promise.withResolvers<KeptCommand[]>()
    this.#listing.push(listed)
    send(active, { type: 'kept' })
    return listed.promise
  }

  stop(id: string) {
    const starting = this.#starting.get(id)
    if (starting && !starting.sent) return this.#failed(id, 'Command cancelled')
    if (this.#socket && (this.#running.has(id) || starting)) send(this.#socket, { type: 'stop', id })
  }

  hold() {
    if (this.#socket) send(this.#socket, { type: 'hold' })
  }

  close() {
    const socket = this.#socket
    this.#forget()
    socket?.end()
  }

  #connected() {
    clearTimeout(this.#idle)
    this.#connection ??= this.#dial()
    return this.#connection
  }

  async #ensured() {
    const socket = await this.#connected()
    if (socket) return socket
    this.#connection ??= launchKeeper(this.#home).then(() => this.#dial()).catch(error => {
      this.#connection = undefined
      throw error
    })
    const launched = await this.#connection
    if (!launched) throw new Error("sand couldn't reach the keeper of background commands")
    return launched
  }

  async #dial() {
    const socket = await connectKeeper(this.#place, report => this.#take(report))
    if (!socket) {
      this.#connection = undefined
      return undefined
    }
    this.#socket = socket
    socket.on('close', () => this.#lost(socket))
    return socket
  }

  #take(report: Report) {
    switch (report.type) {
      case 'started':
        return this.#started(report.command)
      case 'failed':
        return this.#failed(report.id, report.error)
      case 'output':
        return this.#hooks.output(report.id, report.text)
      case 'exit':
        return this.#exited(report.id, report.code)
      case 'kept':
        return this.#listed(report.commands)
      case 'foreground':
        if (report.opened) {
          clearTimeout(this.#opening.get(report.opened))
          this.#opening.delete(report.opened)
        }
        this.#foreground = report.count
        return this.#closeIdle()
      case 'welcome':
        for (const id of report.active ?? []) this.#running.add(id)
        this.#foreground = report.foreground ?? 0
        return
    }
  }

  #started(command: KeptCommand) {
    this.#running.add(command.id)
    this.#starting.get(command.id)?.resolve()
    this.#starting.delete(command.id)
    this.#hooks.started(command)
  }

  #failed(id: string, error: string) {
    this.#starting.get(id)?.reject(new Error(error))
    this.#starting.delete(id)
    this.#closeIdle()
  }

  #exited(id: string, code: number) {
    this.#starting.get(id)?.resolve()
    this.#starting.delete(id)
    this.#running.delete(id)
    this.#hooks.exit(id, code)
    this.#closeIdle()
  }

  #listed(commands: KeptCommand[]) {
    for (const command of commands) if (command.code === undefined) this.#running.add(command.id)
    this.#listing.shift()?.resolve(commands)
    this.#closeIdle()
  }

  #closeIdle() {
    clearTimeout(this.#idle)
    if (this.#running.size || this.#starting.size || this.#listing.length || this.#opening.size || this.#foreground) return
    this.#idle = setTimeout(() => this.close(), IDLE_MS)
  }

  #lost(socket: Socket) {
    if (socket !== this.#socket) return
    const running = [...this.#running]
    const lost = new Error('the keeper of background commands stopped')
    for (const started of this.#starting.values()) started.reject(lost)
    for (const listed of this.#listing) listed.resolve([])
    this.#forget()
    for (const id of running) this.#hooks.exit(id, LOST_CODE)
  }

  #forget() {
    clearTimeout(this.#idle)
    for (const timer of this.#opening.values()) clearTimeout(timer)
    this.#opening.clear()
    this.#foreground = 0
    this.#socket = undefined
    this.#connection = undefined
    this.#running.clear()
    this.#starting.clear()
    this.#listing.length = 0
  }
}
