-- Replies, edit and resolve for question notes.
alter table public.question_comments
  add column if not exists parent_id uuid references public.question_comments(id) on delete cascade,
  add column if not exists edited_at timestamptz,
  add column if not exists resolved_at timestamptz,
  add column if not exists resolved_by text;

drop policy if exists "staff update comments" on public.question_comments;
create policy "staff update comments" on public.question_comments for update to authenticated
  using (public.my_role() in ('admin', 'manager'))
  with check (public.my_role() in ('admin', 'manager'));

-- Anyone on staff may resolve or reopen a thread; only the author may change the text.
create or replace function public.question_comments_guard() returns trigger
language plpgsql set search_path = '' as $$
declare me text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  if new.id <> old.id or new.question_id <> old.question_id or new.author_email <> old.author_email
     or new.created_at <> old.created_at or new.parent_id is distinct from old.parent_id then
    raise exception 'These fields cannot be changed';
  end if;
  if new.body <> old.body then
    if old.author_email <> me then raise exception 'Only the author can edit a note'; end if;
    new.edited_at := now();
  end if;
  if new.resolved_at is distinct from old.resolved_at then
    new.resolved_by := case when new.resolved_at is null then null else me end;
  end if;
  return new;
end $$;
drop trigger if exists question_comments_guard on public.question_comments;
create trigger question_comments_guard before update on public.question_comments
  for each row execute function public.question_comments_guard();
