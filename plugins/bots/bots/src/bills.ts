import type { Database } from 'bun:sqlite'

type Bill = {
  turn: string
  payer: string
  session: string
  at: number
}

const createBills = (db: Database) => {
  const since = db.query<Bill, { at: number }>('select turn, payer, session, at from bot_bills where at >= $at')
  const save = db.query<unknown, Bill>('insert or replace into bot_bills (turn, payer, session, at) values ($turn, $payer, $session, $at)')
  const prune = db.query<unknown, { at: number }>('delete from bot_bills where at < $at')

  return {
    since: (at: number) => since.all({ at }),
    save: (bill: Bill) => void save.run(bill),
    prune: (at: number) => void prune.run({ at }),
  }
}

export { type Bill, createBills }
