-- Slice 3 (release candidate): server-assigned room creator, speaker voice
-- preset on members, and a per-message voice snapshot at acceptance.
-- Additive and safe to run repeatedly against an existing database.

alter table rooms add column if not exists created_by_member_id text;

alter table room_members add column if not exists voice_preset text;

alter table messages add column if not exists voice_preset text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'room_members_voice_preset_valid'
  ) then
    alter table room_members
      add constraint room_members_voice_preset_valid
      check (voice_preset in ('male', 'female'));
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'messages_voice_preset_valid'
  ) then
    alter table messages
      add constraint messages_voice_preset_valid
      check (voice_preset in ('male', 'female'));
  end if;
end $$;
