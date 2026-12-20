import { createLedger } from '@sand/ledger/contract'
import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAccounts } from '../src/auth/accounts'
import { readPlaces } from '../src/auth/places'
import { createPlans } from '../src/auth/plans'
import type { AppPlan, Limits, PlanLimits } from '../src/contract'
import { createLimits, createLimitsPersistence, mergeSavedLimits } from '../src/limits'
import { createLocal } from '../src/local'

const sampleLimits: PlanLimits = {
  windows: [
    { id: 'weekly-gemini', label: 'Weekly · Gemini', used: 0.4, duration: 7 * 86_400_000, resetsAt: Date.now() + 86_400_000 },
    { id: '5h-gemini', label: '5-hour · Gemini', used: 0.2, duration: 5 * 3_600_000, resetsAt: Date.now() + 3_600_000 },
  ],
}

test('persisted limits reload immediately from sand.db after restart and ignore empty overwrites', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sand-limits-'))
  const file = join(dir, 'sand.db')
  try {
    const firstDb = new Database(file, { create: true, strict: true })
    const firstLedger = createLedger(firstDb)
    const firstPersistence = createLimitsPersistence(firstLedger)
    const firstStore = createLimits({
      saved: firstPersistence.load(),
      persist: firstPersistence.write,
      changed() {},
      report(error) {
        throw error
      },
    })

    firstStore.save('agy', sampleLimits)
    firstStore.save('agy', { windows: [] })
    expect(firstStore.all().agy?.windows).toHaveLength(2)
    firstDb.close()

    const secondDb = new Database(file, { create: true, strict: true })
    const secondLedger = createLedger(secondDb)
    const secondPersistence = createLimitsPersistence(secondLedger)
    const reloaded = secondPersistence.load()
    expect(reloaded.agy?.windows.map(window => [window.label, window.used])).toEqual([
      ['Weekly · Gemini', 0.4],
      ['5-hour · Gemini', 0.2],
    ])

    const newer: Limits = { source: 'agy', windows: [{ ...sampleLimits.windows[0]!, used: 0.56 }], updated: (reloaded.agy?.updated ?? 0) + 1000 }
    const merged = mergeSavedLimits(reloaded, { agy: newer })
    expect(merged.agy?.windows[0]?.used).toBe(0.56)
    secondDb.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a transient status check error with a problem keeps a signed-in app plan signed in', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sand-plans-'))
  try {
    let probeResult: { installed: boolean; signedIn: boolean; plan?: string; problem?: string } = {
      installed: true,
      signedIn: true,
      plan: 'Google AI Ultra',
    }
    const plan: AppPlan = {
      id: 'agy',
      label: 'Antigravity',
      name: 'Gemini',
      detail: 'Test',
      logo: 'antigravity',
      app: 'Antigravity',
      install: 'https://example.com',
      caps: { native: true, resume: true, inject: false, reconfigure: [], processScope: 'shared', cacheTtlMs: 60_000 },
      toolLoading: 'reopen',
      status: async () => probeResult,
      signIn: async () => {
        throw new Error('unused')
      },
      signOut: async () => {},
      models: async () => [],
      usage: async () => sampleLimits,
      open: async () => {
        throw new Error('unused')
      },
    }

    const plans = createPlans({
      saved: { agy: { installed: true, signedIn: true, plan: 'Google AI Ultra' } },
      places: await readPlaces(dir),
      save: async () => {},
      changed() {},
      dropped() {},
    })
    plans.register(plan)
    await plans.refresh('agy')
    expect(plans.status('agy')).toEqual({ installed: true, signedIn: true, plan: 'Google AI Ultra' })

    probeResult = { installed: true, signedIn: false, problem: 'temporary timeout' }
    await plans.refresh('agy')
    expect(plans.status('agy')).toEqual({ installed: true, signedIn: true, plan: 'Google AI Ultra', problem: 'temporary timeout' })

    probeResult = { installed: true, signedIn: false }
    await plans.refresh('agy')
    expect(plans.status('agy')).toEqual({ installed: true, signedIn: false })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('concurrent refreshLimits calls are deduped and transient probe failures preserve persisted limits', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sand-local-limits-'))
  try {
    let usageCalls = 0
    let usageResult: () => Promise<PlanLimits | undefined> = async () => {
      usageCalls++
      await Bun.sleep(25)
      return { windows: [{ ...sampleLimits.windows[0]!, used: 0.55 }] }
    }
    const plan: AppPlan = {
      id: 'agy',
      label: 'Antigravity',
      name: 'Gemini',
      detail: 'Test',
      logo: 'antigravity',
      app: 'Antigravity',
      install: 'https://example.com',
      caps: { native: true, resume: true, inject: false, reconfigure: [], processScope: 'shared', cacheTtlMs: 60_000 },
      toolLoading: 'reopen',
      status: async () => ({ installed: true, signedIn: true, plan: 'Google AI Ultra' }),
      signIn: async () => {
        throw new Error('unused')
      },
      signOut: async () => {},
      models: async () => [],
      usage: () => usageResult(),
      open: async () => {
        throw new Error('unused')
      },
    }

    const plans = createPlans({
      saved: { agy: { installed: true, signedIn: true, plan: 'Google AI Ultra' } },
      places: await readPlaces(dir),
      save: async () => {},
      changed() {},
      dropped() {},
    })
    plans.register(plan)
    const accounts = createAccounts(join(dir, 'auth.json'), plans, () => {})
    const catalog = { entries: () => [], ready: Promise.resolve(), price: () => undefined } as never
    const limits = createLimits({
      saved: { agy: { source: 'agy', windows: sampleLimits.windows, updated: Date.now() - 60_000 } },
      changed() {},
      report() {},
    })
    const local = createLocal({
      accounts,
      plans,
      catalog,
      limits,
      claude: {} as never,
      openai: {} as never,
      compat: {} as never,
      bridges: { release() {} } as never,
    })

    expect(local.allLimits()[0]?.windows[0]?.used).toBe(0.4)

    const [first, second] = await Promise.all([local.refreshLimits(), local.refreshLimits()])
    expect(usageCalls).toBe(1)
    expect(first?.windows[0]?.used).toBe(0.55)
    expect(second?.windows[0]?.used).toBe(0.55)

    usageResult = async () => {
      usageCalls++
      throw new Error('transient CLI crash')
    }
    await local.refreshLimits()
    expect(local.allLimits()[0]?.windows[0]?.used).toBe(0.55)
    expect(accounts.reportsLimits('agy')).toBe(true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})


test('quota history keeps changes, scoped anchors and resets but prunes expired observations', () => {
  const db = new Database(':memory:', { strict: true })
  try {
    const store = createLimitsPersistence(createLedger(db))
    const now = Date.now()
    const hour = 3_600_000
    const window = sampleLimits.windows[0]!
    const record = (at: number, used: number, resetsAt = now) => store.write({ source: 'sample', windows: [{ ...window, used, resetsAt }], updated: at })
    record(now - 36 * 24 * hour, 0.1)
    record(now - 2 * hour, 0.2)
    record(now - 1.5 * hour, 0.2, now + 1)
    record(now - 1.25 * hour, 0.2, now - 5_000)
    record(now - 1.1 * hour, 0.2, now + 60_000)
    record(now - hour, 0.2)
    record(now - 1, 0.21)
    record(now, 0.21, now + 7 * 24 * hour)
    const rows = store.readings(0)
    expect(rows.map(row => row.at)).toEqual([now - 2 * hour, now - hour, now - 1, now])
    expect(rows.at(-1)).toMatchObject({ source: 'sample', windowId: window.id, scope: 'Gemini', used: 0.21, reset: now + 7 * 24 * hour })
    expect(db.query('select count(*) as n from quota_readings').get()).toEqual({ n: 4 })
  } finally {
    db.close()
  }
})
