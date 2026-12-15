create table pending (
  id text primary key,
  conversation text not null,
  kind text not null,
  prompt text not null,
  label text not null,
  origin text not null,
  held integer not null default 0,
  at integer not null,
  owner text not null default 'thread'
);
create table turns (
  id text primary key,
  owner text not null,
  conversation text not null,
  ordinal integer not null,
  status text not null,
  origin text not null,
  source text not null,
  model text not null,
  effort text,
  speed text not null,
  provider_thread text,
  prompt text not null,
  holder text not null,
  lease integer not null,
  cancel integer not null default 0,
  step integer not null default 0,
  usage text not null,
  partial text,
  waiting text,
  stop_reason text,
  error text,
  detail text,
  started integer not null,
  ended integer,
  pending text,
  outputs text,
  recoveries integer not null default 0,
  handed integer not null default 0,
  unique (owner, conversation, ordinal)
);
create index turns_open on turns (owner, conversation, lease) where ended is null;
create index pending_conversation on pending (owner, conversation, at);
create table receipts (
  owner text not null,
  conversation text not null,
  request text not null,
  result text not null,
  at integer not null,
  primary key (owner, conversation, request)
);
