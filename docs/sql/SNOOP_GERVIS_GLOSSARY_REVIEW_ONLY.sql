-- Optional pilot capability, tested only on the synthetic release schema.
-- Use together with GERVIS_LEARNING_ENABLED. No conversations or member IDs.
begin;
create table if not exists public.gervis_learning (
  club_id uuid not null references public.clubs(id) on delete cascade,
  kind text not null check (kind = 'pronunciation'),
  phrase text not null check (phrase ~ '^[[:alpha:]][[:alpha:] ''&.-]{1,59}$' and phrase=btrim(phrase)),
  meaning text not null check (meaning ~ '^[[:alpha:]][[:alpha:] ''&.-]{1,99}$' and meaning=btrim(meaning)),
  approved_by uuid not null,
  approved_at timestamptz not null default now(),
  primary key (club_id,kind,phrase)
);
alter table public.gervis_learning enable row level security;
revoke all on public.gervis_learning from public, anon, authenticated;
grant select,insert,update,delete on public.gervis_learning to authenticated;
drop policy if exists gervis_club_admin on public.gervis_learning;
create policy gervis_club_admin on public.gervis_learning
for all to authenticated
using (club_id=(select public.current_club_id()) and public.is_current_user_club_admin(club_id))
with check (
  club_id=(select public.current_club_id()) and public.is_current_user_club_admin(club_id)
  and approved_by=(select auth.uid())
);
commit;
