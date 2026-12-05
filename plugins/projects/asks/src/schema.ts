const schema = [
  [
    `create table project_asks (
      id text primary key,
      trace text not null,
      hop integer not null,
      asker text not null,
      sender text not null,
      target text not null,
      question text not null,
      context text not null,
      status text not null,
      created integer not null,
      expires integer not null,
      answer text,
      pending text
    )`,
    'create index project_asks_open on project_asks (status, expires)',
    'create index project_asks_pair on project_asks (sender, target, created)',
    'create index project_asks_pending on project_asks (target, pending)',
    `create table project_messages (
      id text primary key,
      trace text not null,
      hop integer not null,
      asker text not null,
      sender text not null,
      target text not null,
      created integer not null
    )`,
    'create index project_messages_pair on project_messages (sender, target, created)',
    'create table project_ask_key (secret blob not null)',
  ],
]

export { schema }
