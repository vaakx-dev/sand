import type { Ledger } from '@sand/ledger/contract'
import { mediaSchema } from '../media/used'
import { usageIndexes, usageWatermarkSchema } from '../usage'

const touch = (id: string) => `insert or replace into changes (session) values (${id})`

const initial = [
  `create table chats (
    id text primary key,
    created integer not null,
    cwd text not null,
    project text,
    head text,
    kind text not null,
    parent text,
    origin text,
    title text not null default '',
    talked integer not null default 0,
    seen integer not null default 1,
    pinned integer not null default 0,
    archived integer,
    snoozed integer,
    position real
  )`,
  'create table entries (id text primary key, session text not null, parent text, at integer not null, type text not null, data text not null, size integer, seq integer, turn text)',
  'create index chats_parent on chats (parent)',
  'create index entries_session_type_at on entries (session, type, at)',
  'create index entries_session_seq on entries (session, seq)',
  'create index entries_type_at on entries (type, at)',
  'create table changes (seq integer primary key autoincrement, session text not null unique)',
  'create table sync (id integer primary key check (id = 1), epoch text not null)',
  'insert into sync (id, epoch) values (1, lower(hex(randomblob(8))))',
  `create trigger changes_chat_created after insert on chats begin ${touch('new.id')}; end`,
  `create trigger changes_chat_updated after update on chats begin ${touch('new.id')}; end`,
]

const denormalizeSummaries = [
  'alter table chats add column updated integer',
  'alter table chats add column messages integer not null default 0',
  `update chats set
    updated = (select max(at) from entries where session = chats.id and type != 'system'),
    messages = (select count(*) from entries where session = chats.id and type = 'message')`,
  `create trigger if not exists entries_chat_inserted after insert on entries when new.type != 'system' begin
    update chats
    set
      updated = case when updated is null or new.at > updated then new.at else updated end,
      messages = messages + (new.type = 'message')
    where id = new.session;
  end`,
  `create trigger if not exists entries_chat_deleted after delete on entries when old.type != 'system' begin
    update chats
    set
      updated = (select max(at) from entries where session = old.session and type != 'system'),
      messages = messages - (old.type = 'message')
    where id = old.session;
  end`,
  `create trigger if not exists entries_chat_updated after update of at, type, session on entries when old.type != 'system' or new.type != 'system' begin
    update chats
    set
      updated = (select max(at) from entries where session = old.session and type != 'system'),
      messages = (select count(*) from entries where session = old.session and type = 'message')
    where id = old.session;
    update chats
    set
      updated = (select max(at) from entries where session = new.session and type != 'system'),
      messages = (select count(*) from entries where session = new.session and type = 'message')
    where new.session != old.session and id = new.session;
  end`,
]

const indexEntriesByType = ['create index if not exists entries_type_at on entries (type, at)']

const SCHEMA_VERSION = 5

const schema: string[][] = [
  initial,
  ...Array.from({ length: SCHEMA_VERSION - 1 }, () => []),
  denormalizeSummaries,
  indexEntriesByType,
  usageIndexes,
  usageWatermarkSchema,
  ['create index chats_updated on chats(coalesce(updated, created) desc)'],
  ['alter table entries add column client_request_id text'],
  mediaSchema,
]

const migrateChats = (ledger: Ledger) => ledger.migrate('chats', schema)

export { migrateChats }
