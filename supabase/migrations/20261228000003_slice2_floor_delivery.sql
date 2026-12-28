-- Slice 2: server floor lease, room revision, durable message processing.
-- Additive and safe to run repeatedly against an existing database.

alter table rooms add column if not exists floor_member_id text;
alter table rooms add column if not exists floor_turn_token bigint not null default 0;
alter table rooms add column if not exists floor_expires_at timestamptz;
alter table rooms add column if not exists revision bigint not null default 0;

alter table messages add column if not exists attempts integer not null default 0;

update messages set status = 'ready' where status = 'sent' and source_text <> '';

alter table message_renditions add column if not exists status text not null default 'ready';
alter table message_renditions add column if not exists text_language text;

update message_renditions set text_language = language where text_language is null;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'message_renditions_status_valid'
  ) then
    alter table message_renditions
      add constraint message_renditions_status_valid
      check (status in ('pending', 'translating', 'synthesizing', 'ready', 'text_ready', 'failed'));
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'message_renditions_text_language_valid'
  ) then
    alter table message_renditions
      add constraint message_renditions_text_language_valid
      check (text_language in ('hi', 'bn', 'ta', 'te', 'mr', 'gu', 'kn', 'ml', 'pa', 'or', 'en'));
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'messages_status_valid'
  ) then
    alter table messages
      add constraint messages_status_valid
      check (status in ('sent', 'pending', 'transcribing', 'ready', 'failed'));
  end if;
end $$;

create index if not exists messages_pending_claim_idx
  on messages (created_at asc)
  where status in ('pending', 'transcribing');
