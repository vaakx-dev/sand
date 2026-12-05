export const schema = [
  [
    `create table bot_asks (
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
    'create index bot_asks_open on bot_asks (status, expires)',
    'create index bot_asks_pair on bot_asks (sender, target, created)',
    'create index bot_asks_pending on bot_asks (target, pending)',
    `create table bot_messages (
      id text primary key,
      trace text not null,
      hop integer not null,
      asker text not null,
      sender text not null,
      target text not null,
      created integer not null
    )`,
    'create index bot_messages_pair on bot_messages (sender, target, created)',
    'create table bot_ask_key (secret blob not null)',
  ],
]
