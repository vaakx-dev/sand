import type { Json, Rpc } from '@sand/app-plan'
import { plainArgs, sandArgs } from './args'
import { codex } from './binary'
import { writeCatalog } from './catalog'
import { unwantedFeatures } from './features'
import { type Launch, type ServerHandlers, startServer } from './server'

type Listener = (method: string, params: Json) => void

export interface ThreadServer {
  pid: number
  request(method: string, params?: Json): Promise<Json>
  close(): Promise<void>
}

const unhandled = (params: Json) => Promise.reject(new Error(`No sand chat runs Codex thread ${String(params.threadId)} here`))

export type Pool = ReturnType<typeof createPool>

export interface CodexPlace {
  folder: string
  home: string
}

export const createPool = ({ folder, home }: CodexPlace, version: string) => {
  let launch: Promise<Launch> | undefined

  const survey = async () => {
    const binary = await codex.require()
    const plain = await startServer({ binary, args: plainArgs, home }, version, { notify() {}, call: unhandled, exit() {} })
    const features = await plain
      .request('model/list', {})
      .then(() => unwantedFeatures(plain))
      .finally(() => plain.close())
    return { binary, home, args: sandArgs({ catalog: await writeCatalog(folder, home), features }) }
  }

  const surveyed = () =>
    (launch ??= survey().catch(error => {
      launch = undefined
      throw error
    }))

  return serverPool(async handlers => startServer(await surveyed(), version, handlers))
}

export const serverPool = (spawn: (handlers: ServerHandlers) => Promise<Rpc>) => {
  const listeners = new Set<Listener>()
  const members = new Set<Promise<Rpc>>()
  let control: Promise<Rpc> | undefined

  const broadcast: Listener = (method, params) => listeners.forEach(listen => listen(method, params))

  const controlRpc = () =>
    (control ??= spawn({ notify: broadcast, call: unhandled, exit: () => (control = undefined) }).catch(error => {
      control = undefined
      throw error
    }))

  const open = async (handlers: ServerHandlers): Promise<ThreadServer> => {
    const starting = spawn({
      notify(method, params) {
        broadcast(method, params)
        handlers.notify(method, params)
      },
      call: handlers.call,
      exit(error) {
        members.delete(starting)
        handlers.exit(error)
      },
    })
    members.add(starting)
    const rpc = await starting.catch(error => {
      members.delete(starting)
      throw error
    })
    return {
      pid: rpc.pid,
      request: rpc.request,
      close() {
        members.delete(starting)
        return rpc.close()
      },
    }
  }

  return {
    request: async (method: string, params: Json = {}) => (await controlRpc()).request(method, params),
    open,
    listen(listener: Listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    close() {
      void control?.then(rpc => rpc.close(), () => {})
      control = undefined
      members.forEach(starting => void starting.then(rpc => rpc.close(), () => {}))
      members.clear()
    },
  }
}
