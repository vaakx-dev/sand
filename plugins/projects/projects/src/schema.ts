const schema: string[][] = [
  [
    `create table project_agents (
      id text primary key,
      project_id text not null,
      role text not null,
      name text not null,
      domain text not null default '',
      parent_id text,
      paused integer not null default 0,
      budget real,
      turns_per_hour integer,
      turns_per_day integer,
      tokens_per_hour integer,
      tokens_per_day integer,
      created integer not null,
      updated integer not null
    )`,
    'create index project_agents_project on project_agents (project_id, role)',
    'create index project_agents_parent on project_agents (parent_id)',
    `create table project_jobs (
      id text primary key,
      agent_id text not null,
      title text not null,
      goal text not null default '',
      done integer not null default 0,
      paused integer not null default 0,
      created integer not null,
      updated integer not null
    )`,
    'create index project_jobs_agent on project_jobs (agent_id, created)',
    `create table project_bills (
      turn text primary key,
      payer text not null,
      session text not null,
      at integer not null
    )`,
    'create index project_bills_at on project_bills (at)',
    `create table project_migrations (
      name text primary key,
      applied_at integer not null
    )`,
  ],
]

export { schema }
