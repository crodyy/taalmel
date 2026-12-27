-- Taalmel Milestone 4: messages + per-language renditions.
-- Audio is stored as bytea for the hackathon demo (short clips);
-- move to Supabase Storage with signed URLs when scaling beyond demo.
-- Additive and safe to run repeatedly.

create table if not exists messages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references rooms(id) on delete cascade,
  client_id text not null,
  sender_id text not null,
  source_language text not null,
  source_text text not null default '',
  status text not null default 'sent',
  audio bytea,
  audio_content_type text,
  duration_sec integer,
  created_at timestamptz not null default now(),
  constraint messages_room_client_unique unique (room_id, client_id)
);

create table if not exists message_renditions (
  message_id uuid not null references messages(id) on delete cascade,
  language text not null,
  text text not null,
  audio bytea,
  primary key (message_id, language)
);

create index if not exists messages_room_created_idx
  on messages (room_id, created_at);

-- Same posture as rooms/room_members: API connects as postgres role (bypasses
-- RLS); block direct PostgREST/anon access.
alter table messages enable row level security;
alter table message_renditions enable row level security;
