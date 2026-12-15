import type { Database } from 'bun:sqlite'

type Bill = {
  turn: string
  payer: string
  session: string
  at: number
}

interface Bills {
  since(at: number): Bill[]
  save(bill: Bill): void
  prune(at: number): void
}

const VALID_TABLE = /^[a-z_][a-z0-9_]*$/i

const createBills = (db: Database, tableName: string): Bills => {
  if (!VALID_TABLE.test(tableName)) throw new Error(`Invalid bills table name: ${tableName}`)
  const since = db.query<Bill, [number]>(`select turn, payer, session, at from ${tableName} where at >= ?`)
  const save = db.query<unknown, [string, string, string, number]>(`insert or replace into ${tableName} (turn, payer, session, at) values (?, ?, ?, ?)`)
  const prune = db.query<unknown, [number]>(`delete from ${tableName} where at < ?`)

  return {
    since: (at: number) => since.all(at),
    save: (bill: Bill) => void save.run(bill.turn, bill.payer, bill.session, bill.at),
    prune: (at: number) => void prune.run(at),
  }
}

export { type Bill, type Bills, createBills }
