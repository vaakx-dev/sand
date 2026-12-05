const schema = [
  [
    `create table project_watch_paused (
      id text primary key,
      paused integer not null
    )`,
  ],
]

export { schema }
