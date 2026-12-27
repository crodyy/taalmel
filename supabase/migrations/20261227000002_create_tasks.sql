-- Taalmel Milestone 4 slice B: task drafts/published tasks + responses.
-- Additive and safe to run repeatedly.

create table if not exists tasks (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references rooms(id) on delete cascade,
  source_message_id uuid references messages(id) on delete cascade,
  created_by text not null,
  action text not null default '',
  location text not null default '',
  headcount integer not null default 1 check (headcount between 1 and 50),
  status text not null default 'draft'
    check (status in ('draft', 'published', 'closed', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists task_responses (
  task_id uuid not null references tasks(id) on delete cascade,
  member_id text not null,
  accepted boolean not null default false,
  done boolean not null default false,
  primary key (task_id, member_id)
);

create index if not exists tasks_room_created_idx
  on tasks (room_id, created_at);

-- Same posture as rooms/messages: API connects as postgres role (bypasses
-- RLS); block direct PostgREST/anon access.
alter table tasks enable row level security;
alter table task_responses enable row level security;
