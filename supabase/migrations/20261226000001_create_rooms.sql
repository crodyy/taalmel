-- Taalmel Milestone 3: rooms and room membership.
-- This migration is additive and safe to run against an existing database.

create table if not exists rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  name text not null,
  created_at timestamptz not null default now(),
  constraint rooms_code_unique unique (code),
  constraint rooms_code_format check (code ~ '^[A-Z0-9]{6}$'),
  constraint rooms_name_not_blank check (char_length(btrim(name)) between 1 and 80)
);

create table if not exists room_members (
  room_id uuid not null references rooms(id) on delete cascade,
  member_id text not null,
  name text not null,
  language text not null,
  role text not null,
  session_token_hash text not null,
  joined_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  left_at timestamptz,
  primary key (room_id, member_id),
  constraint room_members_member_id_not_blank check (char_length(btrim(member_id)) between 1 and 128),
  constraint room_members_name_not_blank check (char_length(btrim(name)) between 1 and 80),
  constraint room_members_language_valid check (
    language in ('hi', 'bn', 'ta', 'te', 'mr', 'gu', 'kn', 'ml', 'pa', 'or', 'en')
  ),
  constraint room_members_role_valid check (role in ('organizer', 'volunteer')),
  constraint room_members_token_hash_format check (session_token_hash ~ '^[0-9a-f]{64}$'),
  constraint room_members_token_hash_unique unique (session_token_hash)
);

create index if not exists room_members_active_room_idx
  on room_members (room_id)
  where left_at is null;

-- Defense in depth: no policies = anon/authenticated roles get nothing via
-- PostgREST. Our API connects as the postgres role (bypasses RLS), unaffected.
alter table rooms enable row level security;
alter table room_members enable row level security;
