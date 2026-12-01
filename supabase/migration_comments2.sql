-- Replies, editing, tagging and resolving for the notes on questions.
alter table public.question_comments
  add column if not exists parent_id uuid references public.question_comments(id) on delete cascade,
  add column if not exists edited_at timestamptz,
  add column if not exists resolved_at timestamptz,
  add column if not exists resolved_by text,
  add column if not exists mentions text[] not null default '{}';

-- First names of administrators and managers (for display and tagging).
create or replace function public.staff_names() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when public.my_role() in ('admin','manager') then
    coalesce((select jsonb_agg(jsonb_build_object('email', email,
      'first', initcap(split_part(coalesce(nullif(btrim(full_name), ''), split_part(email, '@', 1)), ' ', 1)),
      'role', role) order by full_name)
      from public.allowed_users where role in ('admin','manager')), '[]'::jsonb)
  else '[]'::jsonb end;
$$;
revoke execute on function public.staff_names() from public, anon;
grant execute on function public.staff_names() to authenticated;

-- Authors edit their own notes.
drop policy if exists "author edits comment" on public.question_comments;
create policy "author edits comment" on public.question_comments for update to authenticated
  using (public.my_role() in ('admin','manager') and author_email = lower(coalesce(auth.jwt() ->> 'email', '')))
  with check (author_email = lower(coalesce(auth.jwt() ->> 'email', '')));

-- Any administrator or manager can resolve or reopen a thread.
create or replace function public.resolve_comment(p_id uuid, p_resolved boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if public.my_role() not in ('admin','manager') then raise exception 'not allowed'; end if;
  update public.question_comments
     set resolved_at = case when p_resolved then now() else null end,
         resolved_by = case when p_resolved then lower(coalesce(auth.jwt() ->> 'email', '')) else null end
   where id = p_id and parent_id is null;
end $$;
revoke execute on function public.resolve_comment(uuid, boolean) from public, anon;
grant execute on function public.resolve_comment(uuid, boolean) to authenticated;
