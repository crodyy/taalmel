-- Task source language: capture the language a task was authored in so
-- published task text can be localized per listener without guessing.
-- Additive and safe to run repeatedly against an existing database.

alter table tasks add column if not exists source_language text;

update tasks t
set source_language = coalesce(
  (select rm.language from room_members rm
   where rm.room_id = t.room_id and rm.member_id = t.created_by),
  'en'
)
where t.source_language is null;

alter table tasks alter column source_language set default 'en';
alter table tasks alter column source_language set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'tasks_source_language_valid'
  ) then
    alter table tasks
      add constraint tasks_source_language_valid
      check (source_language in ('hi', 'bn', 'ta', 'te', 'mr', 'gu', 'kn', 'ml', 'pa', 'or', 'en'));
  end if;
end $$;
