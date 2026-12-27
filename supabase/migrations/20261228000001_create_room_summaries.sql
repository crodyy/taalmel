-- Taalmel Milestone 5: cached multilingual room catch-up summaries.
-- Audio is stored as bytea for the hackathon demo, matching messages/renditions.
-- Additive and safe to run repeatedly.

create table if not exists room_summaries (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references rooms(id) on delete cascade,
  language text not null
    check (language in ('hi', 'bn', 'ta', 'te', 'mr', 'gu', 'kn', 'ml', 'pa', 'or', 'en')),
  window_minutes integer not null default 30 check (window_minutes > 0),
  fingerprint text not null,
  summary_text text not null,
  source_message_ids jsonb not null default '[]'::jsonb
    check (jsonb_typeof(source_message_ids) = 'array'),
  source_message_count integer not null default 0 check (source_message_count >= 0),
  audio bytea,
  audio_content_type text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint room_summaries_room_language_window_unique
    unique (room_id, language, window_minutes)
);

-- Same posture as rooms/messages/tasks: API connects as postgres role (bypasses
-- RLS); block direct PostgREST/anon access.
alter table room_summaries enable row level security;
