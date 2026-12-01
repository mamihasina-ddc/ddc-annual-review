-- Notes on the questions, visible only to administrators and managers.
create table if not exists public.question_comments (
  id uuid primary key default gen_random_uuid(),
  question_id text not null check (char_length(question_id) between 1 and 60),
  author_email text not null default lower(coalesce(auth.jwt() ->> 'email', '')),
  author_name text not null default '',
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists question_comments_q on public.question_comments (question_id, created_at);
alter table public.question_comments enable row level security;

drop policy if exists "staff read comments" on public.question_comments;
drop policy if exists "staff add comments" on public.question_comments;
drop policy if exists "author deletes comment" on public.question_comments;
create policy "staff read comments" on public.question_comments for select to authenticated
  using (public.my_role() in ('admin', 'manager'));
create policy "staff add comments" on public.question_comments for insert to authenticated
  with check (public.my_role() in ('admin', 'manager') and author_email = lower(coalesce(auth.jwt() ->> 'email', '')));
create policy "author deletes comment" on public.question_comments for delete to authenticated
  using (public.my_role() in ('admin', 'manager') and author_email = lower(coalesce(auth.jwt() ->> 'email', '')));
