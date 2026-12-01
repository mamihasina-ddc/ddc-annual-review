-- Database schema for the DDC Annual Review (already applied to the Supabase project).
-- Kept here so the setup can be reviewed or re-created.

create table public.allowed_users (
  email text primary key,
  full_name text,
  role text not null default 'member' check (role in ('member','manager','admin')),
  created_at timestamptz not null default now(),
  constraint allowed_users_email_lowercase check (email = lower(email))
);
alter table public.allowed_users enable row level security;
revoke all on public.allowed_users from anon, authenticated;

create table public.responses (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  status text not null default 'draft' check (status in ('draft','submitted')),
  answers jsonb not null default '{}'::jsonb,
  current_step int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  submitted_at timestamptz
);
alter table public.responses enable row level security;
revoke all on public.responses from anon;
grant select, insert, update on public.responses to authenticated;

create function public.is_allowed() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.allowed_users
                 where email = lower(coalesce(auth.jwt() ->> 'email', '')));
$$;

create function public.my_role() returns text
language sql stable security definer set search_path = '' as $$
  select role from public.allowed_users where email = lower(coalesce(auth.jwt() ->> 'email', ''));
$$;

-- Admins read everyone's answers. Managers read members' answers only (not admins' or other managers').
create function public.can_view(target_email text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case public.my_role()
    when 'admin' then true
    when 'manager' then coalesce((select role from public.allowed_users where email = lower(target_email)), 'member') = 'member'
    else false end;
$$;

revoke execute on function public.is_allowed() from public, anon;
revoke execute on function public.my_role() from public, anon;
revoke execute on function public.can_view(text) from public, anon;
grant execute on function public.is_allowed() to authenticated;
grant execute on function public.my_role() to authenticated;
grant execute on function public.can_view(text) to authenticated;

create function public.responses_before_write() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.email := lower(coalesce(auth.jwt() ->> 'email', new.email));
  new.updated_at := now();
  if new.status = 'submitted' and (tg_op = 'INSERT' or old.status <> 'submitted') then
    new.submitted_at := now();
  end if;
  return new;
end;
$$;

create trigger responses_before_write
before insert or update on public.responses
for each row execute function public.responses_before_write();

create policy "read own response" on public.responses
  for select to authenticated using (user_id = (select auth.uid()));
create policy "team reads by level" on public.responses
  for select to authenticated using ((select public.can_view(email)));
create policy "create own response" on public.responses
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select public.is_allowed()));
create policy "edit own draft" on public.responses
  for update to authenticated
  using (user_id = (select auth.uid()) and status = 'draft' and (select public.is_allowed()))
  with check (user_id = (select auth.uid()));

-- ============================================================
-- Interview schedule (planning sheet <-> questionnaire)
-- The Google Sheet is the source of truth. scripts/sheet-sync.gs pushes it here
-- with sync_interviews_push and pulls the replies with sync_interviews_pull.
-- ============================================================
create table public.app_secrets (name text primary key, value text not null);
alter table public.app_secrets enable row level security;   -- no policy: never readable from the API
-- Set the shared secret once (use a long random value, and put the same value in the script property SYNC_SECRET):
--   insert into public.app_secrets values ('sheet_sync', '<random 64 characters>');

create table public.interviews (
  id uuid primary key default gen_random_uuid(),
  interviewee_name text not null unique,
  interviewee_emails text[] not null default '{}',
  interviewer_names text[] not null default '{}',
  interviewer_emails text[] not null default '{}',
  start_at timestamptz,
  duration_min int not null default 45,
  link text,
  status text not null default 'To schedule',
  reply text check (reply in ('confirmed', 'other_time')),
  reply_note text,
  replied_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.interviews enable row level security;

-- Administrators see everything; interviewers see their interviews;
-- an interviewee sees only an interview that has been proposed (status Proposed or later, with a time).
create policy "read interviews" on public.interviews for select to authenticated using (
  (select public.is_admin())
  or lower(auth.jwt() ->> 'email') = any (interviewer_emails)
  or (lower(auth.jwt() ->> 'email') = any (interviewee_emails) and status <> 'To schedule' and start_at is not null));

create function public.interview_reply(p_id uuid, p_reply text, p_note text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_reply not in ('confirmed', 'other_time') then raise exception 'bad reply'; end if;
  update public.interviews set reply = p_reply, reply_note = left(coalesce(p_note, ''), 500), replied_at = now(), updated_at = now()
  where id = p_id and lower(auth.jwt() ->> 'email') = any (interviewee_emails) and status in ('Proposed', 'Scheduled') and start_at is not null;
  if not found then raise exception 'not allowed'; end if;
end $$;

create function public.sync_interviews_push(p_secret text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb; n int := 0;
begin
  if p_secret is distinct from (select value from public.app_secrets where name = 'sheet_sync') then raise exception 'forbidden'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    insert into public.interviews as i (interviewee_name, interviewee_emails, interviewer_names, interviewer_emails, start_at, duration_min, link, status, updated_at)
    values (r ->> 'name',
      coalesce(array(select lower(jsonb_array_elements_text(r -> 'emails'))), '{}'),
      coalesce(array(select jsonb_array_elements_text(r -> 'interviewers')), '{}'),
      coalesce(array(select lower(jsonb_array_elements_text(r -> 'interviewer_emails'))), '{}'),
      nullif(r ->> 'start_at', '')::timestamptz, coalesce(nullif(r ->> 'duration_min', '')::int, 45),
      nullif(r ->> 'link', ''), coalesce(nullif(r ->> 'status', ''), 'To schedule'), now())
    on conflict (interviewee_name) do update set
      interviewee_emails = excluded.interviewee_emails, interviewer_names = excluded.interviewer_names, interviewer_emails = excluded.interviewer_emails,
      start_at = excluded.start_at, duration_min = excluded.duration_min, link = excluded.link, status = excluded.status,
      -- a new time clears the earlier answer
      reply = case when i.start_at is distinct from excluded.start_at then null else i.reply end,
      reply_note = case when i.start_at is distinct from excluded.start_at then null else i.reply_note end,
      replied_at = case when i.start_at is distinct from excluded.start_at then null else i.replied_at end,
      updated_at = now();
    n := n + 1;
  end loop;
  delete from public.interviews where interviewee_name <> all (select x ->> 'name' from jsonb_array_elements(p_rows) x);
  return jsonb_build_object('rows', n);
end $$;

create function public.sync_interviews_pull(p_secret text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if p_secret is distinct from (select value from public.app_secrets where name = 'sheet_sync') then raise exception 'forbidden'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('name', interviewee_name, 'reply', reply, 'note', reply_note, 'replied_at', replied_at)) from public.interviews), '[]'::jsonb);
end $$;

grant execute on function public.sync_interviews_push(text, jsonb), public.sync_interviews_pull(text) to anon, authenticated;
grant execute on function public.interview_reply(uuid, text, text) to authenticated;
revoke execute on function public.interview_reply(uuid, text, text) from anon;
