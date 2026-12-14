import type { PlanLimits } from '@sand/accounts/contract'
import { tmpdir } from 'node:os'
import { claudeArgs, claudeCatalogEnv, claudeEnv } from '../cli/args'
import { connect, type Connection } from '../cli/connection'
import { usageLimits } from './usage'

const probeWith = async <T>(env: Record<string, string>, work: (connection: Connection) => Promise<T>) => {
  const connection = await connect({ args: claudeArgs({}), env, cwd: tmpdir(), handle: async () => ({}), onMessage: () => {}, onExit: () => {} })
  try {
    return await work(connection)
  } finally {
    void connection.close()
  }
}

export const probe = <T>(config: string | undefined, work: (connection: Connection) => Promise<T>) => probeWith(claudeEnv(config), work)

export const probeCatalog = <T>(config: string | undefined, work: (connection: Connection) => Promise<T>) => probeWith(claudeCatalogEnv(config), work)

const USAGE_TIMEOUT_MS = 15_000
const USAGE_RETRY_DELAY_MS = 1_000

const probeUsageOnce = (config?: string): Promise<PlanLimits | undefined> =>
  probe(config, async connection => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        void connection.close()
        reject(new Error('Claude usage probe timed out'))
      }, USAGE_TIMEOUT_MS)
    })
    try {
      return await Promise.race([
        (async () => {
          await connection.request('initialize', {})
          return usageLimits(await connection.request('get_usage', { skip_behaviors: true }))
        })(),
        timeout,
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
  })

export const readUsage = async (config?: string): Promise<PlanLimits | undefined> => {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const found = await probeUsageOnce(config)
      if (found) return found
    } catch {
      if (attempt === 2) return undefined
    }
    if (attempt < 2) await Bun.sleep(USAGE_RETRY_DELAY_MS)
  }
  return undefined
}
