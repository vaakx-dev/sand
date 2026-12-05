import type { Database } from 'bun:sqlite'
import type { Ask, AskStatus, Link } from './contract'

type Row = Omit<Ask, 'answer' | 'status'> & { status: string; answer: string | null }

type Stored = Row & { pending: string | null }

type Pair = Pick<Ask, 'sender' | 'target'>

const PAIR = '((sender = $sender and target = $target) or (sender = $target and target = $sender))'

const LINKS = `with links as (
  select trace, sender, target, created from project_asks where status != 'escalated'
  union all select trace, sender, target, created from project_messages
)`

const SECRET_BYTES = 32

const toAsk = ({ answer, status, pending: _, ...row }: Stored): Ask => ({
  ...row,
  status: status as AskStatus,
  ...(answer !== null && { answer }),
})

const toRow = ({ answer, ...ask }: Ask): Row => ({ ...ask, answer: answer ?? null })

const openStore = (db: Database) => {
  const insert = db.query<unknown, Row>(
    `insert into project_asks (id, trace, hop, asker, sender, target, question, context, status, created, expires, answer)
     values ($id, $trace, $hop, $asker, $sender, $target, $question, $context, $status, $created, $expires, $answer)`,
  )
  const one = db.query<Stored, { id: string }>('select * from project_asks where id = $id')
  const queued = db.query<unknown, { id: string; pending: string }>('update project_asks set pending = $pending where id = $id')
  const fromPending = db.query<Stored, { target: string; pending: string }>('select * from project_asks where target = $target and pending = $pending')
  const close = db.query<unknown, { id: string; status: AskStatus; answer: string | null }>(
    "update project_asks set status = $status, answer = $answer where id = $id and status = 'open'",
  )
  const due = db.query<Stored, { now: number }>("select * from project_asks where status = 'open' and expires <= $now order by expires")
  const next = db.query<{ expires: number | null }, []>("select min(expires) as expires from project_asks where status = 'open'")
  const insertMessage = db.query<unknown, Pick<Link, keyof Link>>(
    `insert into project_messages (id, trace, hop, asker, sender, target, created) values ($id, $trace, $hop, $asker, $sender, $target, $created)`,
  )
  const inTrace = db.query<{ count: number }, Pair & { trace: string }>(`${LINKS} select count(*) as count from links where trace = $trace and ${PAIR}`)
  const since = db.query<{ count: number }, Pair & { since: number }>(`${LINKS} select count(*) as count from links where created >= $since and ${PAIR}`)
  const key = db.query<{ secret: Uint8Array }, []>('select secret from project_ask_key')
  const addKey = db.query<unknown, { secret: Uint8Array }>('insert into project_ask_key (secret) values ($secret)')

  const secret = () => {
    const found = key.get()?.secret
    if (found) return found
    const made = crypto.getRandomValues(new Uint8Array(SECRET_BYTES))
    addKey.run({ secret: made })
    return made
  }

  return {
    save: (ask: Ask) => void insert.run(toRow(ask)),
    passed: ({ id, trace, hop, asker, sender, target, created }: Link) => void insertMessage.run({ id, trace, hop, asker, sender, target, created }),
    get: (id: string) => {
      const row = one.get({ id })
      return row ? toAsk(row) : undefined
    },
    queued: (id: string, pending: string) => void queued.run({ id, pending }),
    fromPending: (target: string, pending: string) => {
      const row = fromPending.get({ target, pending })
      return row ? toAsk(row) : undefined
    },
    close: (id: string, status: Exclude<AskStatus, 'open'>, answer?: string) => close.run({ id, status, answer: answer ?? null }).changes > 0,
    due: (now: number) => due.all({ now }).map(toAsk),
    next: () => next.get()?.expires ?? undefined,
    rounds: ({ sender, target }: Pair, trace: string) => inTrace.get({ sender, target, trace })?.count ?? 0,
    since: ({ sender, target }: Pair, from: number) => since.get({ sender, target, since: from })?.count ?? 0,
    secret,
  }
}

type Store = ReturnType<typeof openStore>

export { openStore, type Store }
