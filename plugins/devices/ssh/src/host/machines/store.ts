import { jsonStore } from '@sand/util/fs'
import { join } from 'node:path'
import { z } from 'zod'

const port = z.number().int().min(1).max(65535)

const machineSchema = z.object({
  pc: z.string().min(1),
  host: z.string().min(1),
  name: z.string().min(1),
  target: z.string().min(1),
  platform: z.enum(['linux', 'darwin', 'win32']),
  lport: port,
  rport: port,
})

export type Machine = z.infer<typeof machineSchema>

const fileSchema = z.object({ machines: z.array(machineSchema) })

export const openStore = async (home: string) => {
  const store = jsonStore(join(home, 'ssh', 'machines.json'), {
    parse: data => fileSchema.safeParse(data).data,
    fallback: () => ({ machines: [] }),
  })
  const machines = new Map((await store.read()).machines.map(machine => [machine.pc, machine]))

  const write = () => store.write({ machines: [...machines.values()] })

  return {
    list: () => [...machines.values()],
    get: (pc: string) => machines.get(pc),
    put(machine: Machine) {
      machines.set(machine.pc, machine)
      return write()
    },
    remove(pc: string) {
      if (!machines.delete(pc)) return Promise.resolve()
      return write()
    },
  }
}

export type Store = Awaited<ReturnType<typeof openStore>>
