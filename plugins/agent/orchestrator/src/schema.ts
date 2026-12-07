export const schema = [
  [
    'create table thread_starts (request text primary key, thread text not null, at integer not null)',
    'create table thread_starters (thread text primary key, owner text not null, id text not null, subagent integer not null default 1, pc text, at integer not null)',
    'create table thread_reports (request text primary key, pc text not null, report text not null, at integer not null)',
    'create table thread_owed (thread text primary key, pc text not null, action text not null)',
  ],
  [],
  [],
  [],
  [],
  [
    'create table agent_assignments (thread text primary key, kind text not null, reply_owner text not null, reply_id text not null, reply_pc text, parent_owner text, parent_id text, updated_at integer not null)',
    'create table agent_batches (parent_id text not null, parent_owner text not null, thread text not null, active integer not null default 1, report text, quiet integer not null default 0, turn_id text, primary key (parent_id, thread))',
  ],
]
