import { transact, under } from '../integrations/indexed-db'

export const wipeScope = (scope: string) =>
  transact(['meta', 'threads', 'tails', 'entries', 'records'], 'readwrite', pick => {
    pick('meta').delete(scope)
    pick('meta').delete(under(scope))
    for (const store of ['threads', 'tails', 'entries', 'records'] as const) pick(store).delete(under(scope))
    return () => undefined
  })

export const otherScopes = (scope: string) =>
  transact(['meta'], 'readonly', pick => {
    const keys = pick('meta').getAllKeys()
    return () => (keys.result as IDBValidKey[]).filter((key): key is string => typeof key === 'string' && key !== scope)
  })
