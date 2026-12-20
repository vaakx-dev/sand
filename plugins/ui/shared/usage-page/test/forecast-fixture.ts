import type { Limits, LimitWindow } from '@sand/accounts/contract'
import { type AccountUsage, day, type History, hour, hourKey, startOfHour } from '@sand/usage/contract'

export const now = startOfHour(Date.now()) + 30 * 60_000
export const home = 'home-pc'

const win = (id: string, label: string, used: number, duration: number, resetsIn: number): LimitWindow => ({
  id,
  label,
  used,
  duration,
  resetsAt: now + resetsIn,
})

const account = (kind: string, label: string, provider: string, windows: LimitWindow[]): AccountUsage => ({
  key: `${kind}|${home}`,
  source: kind,
  label,
  provider,
  billing: 'plan',
  kind,
  pc: home,
  pcName: 'Home',
  limits: { source: kind, windows, updated: now } as Limits,
  usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  turns: 0,
  cost: 0,
  billed: 0,
  unpriced: 0,
})

const steadyUse = (keys: string[]): History => {
  const since = startOfHour(now) - 3 * day
  const periods = Array.from({ length: 72 }, (_, index) => ({
    key: hourKey(since + index * hour),
    accounts: Object.fromEntries(keys.map(key => [key, { cost: 1, tokens: 0 }])),
  }))
  return { since, periods }
}

export const accounts = [
  account('agy', 'Antigravity', 'antigravity', [
    win('w-gemini', 'Weekly · Gemini', 0.1, 7 * day, 5 * day),
    win('w-claude', 'Weekly · Claude and GPT models', 0.02, 7 * day, 5 * day),
    win('5h-gemini', '5-hour · Gemini', 0.1, 5 * hour, 2 * hour),
  ]),
  account('codex', 'Codex', 'openai', [
    win('weekly', 'Weekly', 0.3, 7 * day, 3 * day),
    win('5h', '5-hour', 0.4, 5 * hour, 3 * hour),
    win('daily', '1-day', 0.2, day, 12 * hour),
  ]),
]
export const history = steadyUse(accounts.map(item => item.key))

history.profiles = accounts.flatMap(account => account.limits!.windows.map(window => {
  const reset = window.resetsAt! - window.duration!
  return {
    account: account.key,
    id: window.id,
    readings: Array.from({ length: window.duration! / hour + 1 }, (_, i) => {
      const at = now - window.duration! + i * hour
      return at < reset
        ? { at, reset, used: 0.4 + 0.4 * (at - now + window.duration!) / window.duration! }
        : { at, reset: window.resetsAt!, used: window.used * (at - reset) / (now - reset) }
    }),
    pace: { at: now, baseline: Array(24).fill(0.002), recent: 0.002, error: 0.001 },
  }
}))
