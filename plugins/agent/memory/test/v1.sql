create table memory_entries (
  id text not null,
  space text not null,
  owner text not null,
  kind text not null,
  topic text not null,
  text text not null,
  source text not null,
  created integer not null,
  updated integer not null,
  verified_at integer not null,
  ttl_days integer,
  supersedes text,
  conflicts text,
  status text not null,
  trigger_path text,
  trigger_hash text,
  tasks text not null,
  primary key (space, owner, id)
);
create index memory_entries_pending on memory_entries (status);
create virtual table memory_search using fts5(topic, text, content='memory_entries', content_rowid='rowid', tokenize='unicode61 remove_diacritics 2');
create trigger memory_entries_insert after insert on memory_entries begin insert into memory_search (rowid, topic, text) values (new.rowid, new.topic, new.text); end;
create trigger memory_entries_delete after delete on memory_entries begin insert into memory_search (memory_search, rowid, topic, text) values ('delete', old.rowid, old.topic, old.text); end;
create trigger memory_entries_update after update on memory_entries begin insert into memory_search (memory_search, rowid, topic, text) values ('delete', old.rowid, old.topic, old.text); insert into memory_search (rowid, topic, text) values (new.rowid, new.topic, new.text); end;
create table memory_history (
  seq integer primary key,
  space text not null,
  owner text not null,
  entry text not null,
  change text not null,
  before text
);
create index memory_history_entry on memory_history (space, owner, entry, seq);
create index memory_history_change on memory_history (space, owner, change);
create table memory_purged (
  space text not null,
  owner text not null,
  id text not null,
  at integer not null,
  primary key (space, owner, id)
);
create table memory_refs (
  space text not null,
  owner text not null,
  etag integer not null,
  primary key (space, owner)
);
