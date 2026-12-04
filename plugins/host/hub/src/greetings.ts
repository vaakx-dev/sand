import { errorMessage } from '@sand/util'
import type { Dispose } from 'drydock'
import type { Client } from './client'
import type { GreetOptions, HelloField, HelloSource, HelloValues } from './contract'

interface GreetingEntry {
  source: HelloSource<unknown>
  fresh: boolean
}

export interface HostGreetings {
  fresh: HelloValues
  shared: HelloValues
}

export const createGreetings = () => {
  const sources = new Map<string, GreetingEntry>()

  const greet = <T>(field: HelloField<T>, value: HelloSource<T>, options?: GreetOptions): Dispose => {
    const entry: GreetingEntry = {
      source: value as HelloSource<unknown>,
      fresh: options?.fresh ?? value.length >= 2,
    }
    sources.set(field.id, entry)
    return () => {
      if (sources.get(field.id) === entry) sources.delete(field.id)
    }
  }

  const failed = new WeakSet<HelloSource<unknown>>()

  const read = (id: string, source: HelloSource<unknown>, client: Client) => {
    try {
      return source(client.caller, client.socket)
    } catch (error) {
      if (!failed.has(source)) console.error(`hub left the hello field ${id} out: ${errorMessage(error)}`)
      failed.add(source)
      return undefined
    }
  }

  const values = (client: Client): HostGreetings => {
    const fresh: HelloValues = {}
    const shared: HelloValues = {}
    for (const [id, entry] of sources) {
      const value = read(id, entry.source, client)
      if (value !== undefined) (entry.fresh ? fresh : shared)[id] = value
    }
    return { fresh, shared }
  }

  return { greet, values }
}

export type Greetings = ReturnType<typeof createGreetings>
