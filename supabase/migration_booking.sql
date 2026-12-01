-- DDC Annual Review: interview booking from the form + visibility rules
-- Run once in Supabase > SQL Editor > New query > paste > Run.

create table public.interview_admins (email text primary key);
alter table public.interview_admins enable row level security;
insert into public.interview_admins values ('mraminosoa@ddc-international.com'), ('ndelacuesta@ddc-international.com');

create function public.is_interview_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.interview_admins where email = lower(auth.jwt() ->> 'email'))
$$;
revoke execute on function public.is_interview_admin() from public, anon;
grant execute on function public.is_interview_admin() to authenticated;

alter table public.interviews
  add column involves_mg boolean not null default false,
  add column involves_other boolean not null default false,
  add column sched_pending boolean not null default false,
  add column sched_by text;

do $$ declare p record; begin
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'interviews' loop
    execute format('drop policy %I on public.interviews', p.policyname);
  end loop;
end $$;
create policy "read my interviews" on public.interviews for select to authenticated using (
  (select public.is_interview_admin())
  or lower(auth.jwt() ->> 'email') = any (interviewer_emails)
  or lower(auth.jwt() ->> 'email') = any (interviewee_emails));

create or replace function public.interview_reply(p_id uuid, p_reply text, p_note text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_reply not in ('confirmed', 'other_time') then raise exception 'bad reply'; end if;
  update public.interviews set
    reply = p_reply, reply_note = left(coalesce(p_note, ''), 500), replied_at = now(), updated_at = now(),
    status = case when p_reply = 'confirmed' then 'Scheduled' else status end,
    sched_pending = case when p_reply = 'confirmed' then true else sched_pending end,
    sched_by = case when p_reply = 'confirmed' then lower(auth.jwt() ->> 'email') else sched_by end
  where id = p_id and lower(auth.jwt() ->> 'email') = any (interviewee_emails) and status in ('To schedule', 'Proposed', 'Scheduled')
    and (p_reply = 'other_time' or (start_at is not null and status in ('Proposed', 'Scheduled')));
  if not found then raise exception 'not allowed'; end if;
end $$;

create function public.interview_schedule(p_id uuid, p_start timestamptz) returns void
language plpgsql security definer set search_path = public as $$
declare iv public.interviews; me text := lower(auth.jwt() ->> 'email'); is_ee boolean; p_end timestamptz;
begin
  select * into iv from public.interviews where id = p_id;
  if not found then raise exception 'not allowed'; end if;
  is_ee := me = any (iv.interviewee_emails);
  if not (is_ee or me = any (iv.interviewer_emails) or public.is_interview_admin()) then raise exception 'not allowed'; end if;
  if iv.status = 'Done' then raise exception 'This interview is already done'; end if;
  p_end := p_start + iv.duration_min * interval '1 minute';
  if p_start < now() + interval '6 hours' then raise exception 'Please pick a time at least 6 hours from now'; end if;
  if extract(minute from p_start)::int % 15 <> 0 or extract(second from p_start) <> 0 then raise exception 'bad time'; end if;
  if extract(isodow from p_start at time zone 'America/New_York') > 5 or extract(isodow from p_start at time zone 'Indian/Antananarivo') > 5
     or extract(isodow from p_end at time zone 'America/New_York') > 5 or extract(isodow from p_end at time zone 'Indian/Antananarivo') > 5
  then raise exception 'Interviews are held on weekdays only'; end if;
  if exists (select 1 from public.interviews o where o.id <> iv.id and o.start_at is not null and o.status <> 'To schedule'
      and tstzrange(o.start_at, o.start_at + o.duration_min * interval '1 minute') && tstzrange(p_start, p_end)
      and (o.interviewer_emails && iv.interviewer_emails or o.interviewee_emails && iv.interviewee_emails
        or o.interviewer_emails && iv.interviewee_emails or o.interviewee_emails && iv.interviewer_emails))
  then raise exception 'That time was just taken, please pick another one'; end if;
  update public.interviews set
    start_at = p_start,
    status = case when is_ee then 'Scheduled' else 'Proposed' end,
    reply = case when is_ee then 'confirmed' else null end,
    reply_note = null,
    replied_at = case when is_ee then now() else null end,
    sched_pending = true, sched_by = me, updated_at = now()
  where id = p_id;
end $$;
revoke execute on function public.interview_schedule(uuid, timestamptz) from public, anon;
grant execute on function public.interview_schedule(uuid, timestamptz) to authenticated;

create function public.interview_busy(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare iv public.interviews; me text := lower(auth.jwt() ->> 'email');
begin
  select * into iv from public.interviews where id = p_id;
  if not found then return '[]'::jsonb; end if;
  if not (me = any (iv.interviewee_emails) or me = any (iv.interviewer_emails) or public.is_interview_admin()) then raise exception 'not allowed'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('start_at', o.start_at, 'duration_min', o.duration_min))
    from public.interviews o where o.id <> iv.id and o.start_at is not null and o.status <> 'To schedule' and o.start_at > now() - interval '1 day'
      and (o.interviewer_emails && iv.interviewer_emails or o.interviewee_emails && iv.interviewee_emails
        or o.interviewer_emails && iv.interviewee_emails or o.interviewee_emails && iv.interviewer_emails)), '[]'::jsonb);
end $$;
revoke execute on function public.interview_busy(uuid) from public, anon;
grant execute on function public.interview_busy(uuid) to authenticated;

create or replace function public.sync_interviews_push(p_secret text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb; n int := 0;
begin
  if p_secret is distinct from (select value from public.app_secrets where name = 'sheet_sync') then raise exception 'forbidden'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    insert into public.interviews as i (interviewee_name, interviewee_emails, interviewer_names, interviewer_emails, involves_mg, involves_other, start_at, duration_min, link, status, updated_at)
    values (r ->> 'name',
      coalesce(array(select lower(jsonb_array_elements_text(r -> 'emails'))), '{}'),
      coalesce(array(select jsonb_array_elements_text(r -> 'interviewers')), '{}'),
      coalesce(array(select lower(jsonb_array_elements_text(r -> 'interviewer_emails'))), '{}'),
      coalesce((r ->> 'mg')::boolean, false), coalesce((r ->> 'other')::boolean, false),
      nullif(r ->> 'start_at', '')::timestamptz, coalesce(nullif(r ->> 'duration_min', '')::int, 45),
      nullif(r ->> 'link', ''), coalesce(nullif(r ->> 'status', ''), 'To schedule'), now())
    on conflict (interviewee_name) do update set
      interviewee_emails = excluded.interviewee_emails, interviewer_names = excluded.interviewer_names, interviewer_emails = excluded.interviewer_emails,
      involves_mg = excluded.involves_mg, involves_other = excluded.involves_other,
      duration_min = excluded.duration_min, link = excluded.link,
      -- a booking made in the form wins until the sheet has picked it up
      start_at = case when i.sched_pending then i.start_at else excluded.start_at end,
      status = case when i.sched_pending then i.status else excluded.status end,
      reply = case when i.sched_pending or i.start_at is not distinct from excluded.start_at then i.reply else null end,
      reply_note = case when i.sched_pending or i.start_at is not distinct from excluded.start_at then i.reply_note else null end,
      replied_at = case when i.sched_pending or i.start_at is not distinct from excluded.start_at then i.replied_at else null end,
      updated_at = case when i.sched_pending then i.updated_at else now() end;
    n := n + 1;
  end loop;
  delete from public.interviews where interviewee_name <> all (select x ->> 'name' from jsonb_array_elements(p_rows) x);
  return jsonb_build_object('rows', n);
end $$;

drop function public.sync_interviews_pull(text);
create function public.sync_interviews_pull(p_secret text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if p_secret is distinct from (select value from public.app_secrets where name = 'sheet_sync') then raise exception 'forbidden'; end if;
  return jsonb_build_object('asof', now(), 'rows', coalesce((select jsonb_agg(jsonb_build_object(
    'name', interviewee_name, 'reply', reply, 'note', reply_note, 'replied_at', replied_at,
    'pending', sched_pending, 'start_at', start_at, 'status', status)) from public.interviews), '[]'::jsonb));
end $$;

create function public.sync_interviews_ack(p_secret text, p_names text[], p_asof timestamptz) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_secret is distinct from (select value from public.app_secrets where name = 'sheet_sync') then raise exception 'forbidden'; end if;
  update public.interviews set sched_pending = false where interviewee_name = any (p_names) and updated_at <= p_asof;
end $$;
grant execute on function public.sync_interviews_pull(text), public.sync_interviews_ack(text, text[], timestamptz), public.sync_interviews_push(text, jsonb) to anon, authenticated;
