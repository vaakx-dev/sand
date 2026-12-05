import type { Database } from 'bun:sqlite'

const openPauseStore = (db: Database) => {
  const select = db.query<{ paused: number }, { id: string }>('select paused from project_watch_paused where id = $id')
  const upsert = db.query<unknown, { id: string; paused: number }>(
    'insert into project_watch_paused (id, paused) values ($id, $paused) on conflict(id) do update set paused = excluded.paused',
  )
  const remove = db.query<unknown, { id: string }>('delete from project_watch_paused where id = $id')

  return {
    paused: (id: string) => select.get({ id })?.paused === 1,
    setPaused: (id: string, paused: boolean) => {
      if (paused) upsert.run({ id, paused: 1 })
      else remove.run({ id })
    },
    forget: (id: string) => void remove.run({ id }),
  }
}

type PauseStore = ReturnType<typeof openPauseStore>

export { openPauseStore, type PauseStore }
