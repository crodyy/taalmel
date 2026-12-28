-- Slice 1: guest sessions, join-time history boundary, socket credentials.
-- Additive and safe to run against an existing database. Existing room
-- memberships keep working as legacy (guest_id null, history_after_seq 0).

create table if not exists guest_sessions (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  role text not null,
  session_token_hash text not null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint guest_sessions_name_not_blank check (char_length(btrim(name)) between 1 and 80),
  constraint guest_sessions_role_valid check (role in ('organizer', 'volunteer')),
  constraint guest_sessions_token_hash_format check (session_token_hash ~ '^[0-9a-f]{64}$'),
  constraint guest_sessions_token_hash_unique unique (session_token_hash)
);

create table if not exists socket_credentials (
  token_hash text not null,
  room_id uuid not null references rooms(id) on delete cascade,
  member_id text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (token_hash),
  constraint socket_credentials_token_hash_format check (token_hash ~ '^[0-9a-f]{64}$')
);

alter table guest_sessions enable row level security;
alter table socket_credentials enable row level security;

alter table room_members add column if not exists guest_id uuid references guest_sessions(id);
alter table room_members add column if not exists listening_language text;
alter table room_members add column if not exists history_after_seq bigint not null default 0;

update room_members set listening_language = language where listening_language is null;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'room_members_listening_language_valid'
  ) then
    alter table room_members
      add constraint room_members_listening_language_valid
      check (listening_language in ('hi', 'bn', 'ta', 'te', 'mr', 'gu', 'kn', 'ml', 'pa', 'or', 'en'));
  end if;
end $$;

create unique index if not exists one_active_membership_per_guest_idx
  on room_members (guest_id)
  where left_at is null and guest_id is not null;

create sequence if not exists room_message_seq;

alter table messages add column if not exists room_seq bigint;

update messages m
set room_seq = sub.rn
from (
  select id,
         row_number() over (partition by room_id order by created_at asc, id asc) as rn
  from messages
  where room_seq is null
) sub
where m.id = sub.id;

select setval('room_message_seq', greatest((select coalesce(max(room_seq), 1) from messages), 1));

alter table messages alter column room_seq set default nextval('room_message_seq');
alter table messages alter column room_seq set not null;

create index if not exists messages_room_seq_idx on messages (room_id, room_seq);
