const schema: string[][] = [
  [
    `create table agents (
      id text primary key,
      role text not null,
      parent text,
      name text not null,
      initial text not null,
      color text not null,
      group_name text,
      computer text not null default 'none',
      folders text not null default '[]',
      cwd text,
      paused integer not null default 0,
      budget real,
      turns_per_hour integer,
      turns_per_day integer,
      tokens_per_hour integer,
      tokens_per_day integer,
      model text,
      effort text,
      speed text,
      created integer not null,
      updated integer not null
    )`,
    'create index agents_parent on agents (parent)',
    'create index agents_role on agents (role)',
  ],
]

export { schema }
