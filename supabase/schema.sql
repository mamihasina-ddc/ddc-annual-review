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
