import type { Database } from 'bun:sqlite'

export const chatRemover = (db: Database) => {
  const agents = db.query<{ id: string }, { id: string }>("select id from chats where parent = $id and kind = 'agent'")
  const wipe = [
    db.query('delete from entries where session = $session'),
    db.query('delete from chats where id = $session'),
    db.query('insert or replace into changes (session) values ($session)'),
  ]
  const remove = (id: string): string[] => {
    const nested = agents.all({ id }).flatMap(agent => remove(agent.id))
    for (const query of wipe) query.run({ session: id })
    return [id, ...nested]
  }
  return db.transaction((id: string) => remove(id)).immediate
}
