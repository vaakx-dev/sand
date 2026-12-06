import type { Ledger } from '@sand/ledger/contract'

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
  'create table changes (seq integer primary key autoincrement, session text not null unique)',
  'create table sync (id integer primary key check (id = 1), epoch text not null)',
  'insert into sync (id, epoch) values (1, lower(hex(randomblob(8))))',
  `create trigger changes_chat_created after insert on chats begin ${touch('new.id')}; end`,
  `create trigger changes_chat_updated after update on chats begin ${touch('new.id')}; end`,
]

const SCHEMA_VERSION = 5

const schema: string[][] = [initial, ...Array.from({ length: SCHEMA_VERSION - 1 }, () => [])]

const migrateChats = (ledger: Ledger) => ledger.migrate('chats', schema)

export { migrateChats }
