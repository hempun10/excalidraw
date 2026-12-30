create table if not exists boards (
  id text primary key,
  name text not null,
  -- JSON of { elements, appState }
  scene text not null,
  version integer not null default 1,
  -- ms since epoch, by the clock of the device that made the edit
  updated_at bigint not null,
  deleted boolean not null default false
);

create table if not exists files (
  id text primary key,
  mime_type text not null,
  data bytea not null
);

create table if not exists login_attempts (
  ip text not null,
  at timestamptz not null default now()
);

create index if not exists login_attempts_ip_at on login_attempts (ip, at);
