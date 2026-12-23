import { columnsOf } from '@sand/ledger/contract'
import type { Database } from 'bun:sqlite'

function repairPending(db: Database) {
  const columns = columnsOf(db, 'pending')
  const statements = ['create index if not exists pending_conversation on pending (owner, conversation, at)']
  if (!columns.has('rank')) statements.push('alter table pending add column rank integer not null default 0')
  if (!columns.has('fresh')) statements.push('alter table pending add column fresh integer not null default 0')
  return statements
}

export const schema = [
  [
    `create table turns (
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
      pending text,
      outputs text,
      recoveries integer not null default 0,
      handed integer not null default 0,
      stop_reason text,
      error text,
      detail text,
      started integer not null,
      ended integer,
      unique (owner, conversation, ordinal)
    )`,
    'create index turns_open on turns (owner, conversation, lease) where ended is null',
    `create table pending (
      id text primary key,
      owner text not null default 'thread',
      conversation text not null,
      kind text not null,
      prompt text not null,
      label text not null,
      origin text not null,
      held integer not null default 0,
      at integer not null
    )`,
    `create table receipts (
      owner text not null,
      conversation text not null,
      request text not null,
      result text not null,
      at integer not null,
      primary key (owner, conversation, request)
    )`,
  ],
  [],
  [],
  [],
  [],
  [],
  [],
  [],
  [],
  repairPending,
  ['alter table pending add column client_request_id text'],
  ['alter table turns add column additional_pending text'],
]
