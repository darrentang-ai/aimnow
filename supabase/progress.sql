-- =============================================================================
-- Learner progress for the DICT Digital Workforce Hub.
--
-- Run after academy.sql, quiz.sql, quiz-answers.sql and hub.sql. Re-runnable.
-- Read by the hub-progress Edge Function in supabase/functions/hub-progress.
-- =============================================================================

-- A certificate once issued, kept even if the payment is later taken back, so
-- that it can be reported as revoked rather than vanish.
create table if not exists academy_certificates (
  -- The first passing final attempt: the id already in /verify/:id links.
  id         uuid primary key,
  user_id    uuid not null references profiles(id) on delete cascade,
  course_id  text not null,
  issued_at  timestamptz not null,
  revoked_at timestamptz,
  unique (user_id, course_id)
);

-- When someone first finished every lesson. Kept if they later un-tick one.
create table if not exists academy_completions (
  user_id      uuid not null references profiles(id) on delete cascade,
  course_id    text not null,
  completed_at timestamptz not null,
  primary key (user_id, course_id)
);

alter table academy_certificates enable row level security;
alter table academy_completions  enable row level security;
revoke all on academy_certificates, academy_completions from anon, authenticated;

-- Moves whenever anything reported about a learner changes, including things
-- being removed. The "changed since" endpoint reads this.
alter table hub_identities add column if not exists progress_updated_at timestamptz not null default now();

create or replace function hub_touch_sharing()
returns trigger
language plpgsql
as $fn$
begin
  if new.share_progress is distinct from old.share_progress then
    new.progress_updated_at := now();
  end if;
  return new;
end
$fn$;

drop trigger if exists hub_identities_touch on hub_identities;
create trigger hub_identities_touch
  before update on hub_identities
  for each row execute function hub_touch_sharing();

-- Issues the certificate once there is both a payment and a passed final.
create or replace function academy_issue_certificate(p_user uuid, p_course text)
returns void
language sql
security definer
set search_path = public
as $fn$
  insert into academy_certificates (id, user_id, course_id, issued_at)
  select a.id, a.user_id, a.course_id, p.paid_at
    from academy_certificate_payments p
    join academy_quiz_attempts a on a.user_id = p.user_id and a.course_id = p.course_id
   where p.user_id = p_user and p.course_id = p_course
     and a.assessment_id = 'final' and a.passed
   order by a.created_at
   limit 1
  on conflict (user_id, course_id) do update set revoked_at = null
$fn$;

create or replace function academy_record_completion(p_user uuid, p_course text)
returns void
language sql
security definer
set search_path = public
as $fn$
  insert into academy_completions (user_id, course_id, completed_at)
  select p_user, p_course, max(l.created_at)
    from academy_lesson_progress l
    join academy_assessments f on f.course_id = l.course_id and f.assessment_id = 'final'
   where l.user_id = p_user and l.course_id = p_course
   group by f.lessons_required
  having f.lessons_required > 0 and count(*) >= f.lessons_required
  on conflict (user_id, course_id) do nothing
$fn$;

create or replace function hub_after_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_row record;
begin
  if tg_op = 'DELETE' then v_row := old; else v_row := new; end if;

  if tg_table_name = 'academy_certificate_payments' then
    if tg_op = 'DELETE' then
      update academy_certificates set revoked_at = now()
       where user_id = v_row.user_id and course_id = v_row.course_id and revoked_at is null;
    else
      perform academy_issue_certificate(v_row.user_id, v_row.course_id);
    end if;
  elsif tg_table_name = 'academy_quiz_attempts' and tg_op = 'INSERT' then
    -- Covers a payment recorded before the pass.
    if not exists (select 1 from academy_certificates
                    where user_id = v_row.user_id and course_id = v_row.course_id) then
      perform academy_issue_certificate(v_row.user_id, v_row.course_id);
    end if;
  elsif tg_table_name = 'academy_lesson_progress' and tg_op = 'INSERT' then
    perform academy_record_completion(v_row.user_id, v_row.course_id);
  end if;

  update hub_identities set progress_updated_at = now() where user_id = v_row.user_id;
  return null;
end
$fn$;

drop trigger if exists hub_progress_change on academy_lesson_progress;
create trigger hub_progress_change after insert or delete on academy_lesson_progress
  for each row execute function hub_after_change();
drop trigger if exists hub_progress_change on academy_quiz_attempts;
create trigger hub_progress_change after insert or delete on academy_quiz_attempts
  for each row execute function hub_after_change();
drop trigger if exists hub_progress_change on academy_exercise_responses;
create trigger hub_progress_change after insert or update or delete on academy_exercise_responses
  for each row execute function hub_after_change();
drop trigger if exists hub_progress_change on academy_certificate_payments;
create trigger hub_progress_change after insert or delete on academy_certificate_payments
  for each row execute function hub_after_change();

-- Records for what happened before this file was run.
select academy_issue_certificate(user_id, course_id) from academy_certificate_payments p
 where not exists (select 1 from academy_certificates c
                    where c.user_id = p.user_id and c.course_id = p.course_id);
select academy_record_completion(user_id, course_id)
  from (select distinct user_id, course_id from academy_lesson_progress) l;

-- The records the API returns: only learners who signed in through the Hub,
-- chose to share, and have done something. One learner when p_sub is given,
-- otherwise a page in (changed, sub) order.
create or replace function hub_progress(
  p_course    text,
  p_sub       text default null,
  p_since     timestamptz default null,
  p_after_at  timestamptz default null,
  p_after_sub text default null,
  p_limit     integer default 100
)
returns table (sub text, changed_at timestamptz, record jsonb)
language sql
security definer
stable
set search_path = public
as $fn$
  select h.sub,
         h.progress_updated_at,
         jsonb_build_object(
           'learner_id', h.sub,
           'course_id', p_course,
           'started_at', least(l.first_at, a.first_at, e.first_at),
           'last_active_at', greatest(l.last_at, a.last_at, e.last_at),
           'lessons_completed', least(l.done, t.total),
           'lessons_total', t.total,
           'completed_at', done.completed_at,
           'final_assessment', jsonb_build_object(
             'passed', f.passed_at is not null,
             'passed_at', f.passed_at,
             'score_percent', f.percent),
           'certificate', case when c.id is not null then jsonb_build_object(
             'id', c.id,
             'issued_at', c.issued_at,
             'expires_at', null,
             'status', case when c.revoked_at is null then 'valid' else 'revoked' end) end,
           'updated_at', h.progress_updated_at)
    from hub_identities h
    cross join lateral (
      select coalesce(max(lessons_required), 0) as total from academy_assessments
       where course_id = p_course and assessment_id = 'final') t
    cross join lateral (
      select count(*)::integer as done, min(created_at) as first_at, max(created_at) as last_at
        from academy_lesson_progress where user_id = h.user_id and course_id = p_course) l
    cross join lateral (
      select min(created_at) as first_at, max(created_at) as last_at
        from academy_quiz_attempts where user_id = h.user_id and course_id = p_course) a
    cross join lateral (
      select min(updated_at) as first_at, max(updated_at) as last_at
        from academy_exercise_responses where user_id = h.user_id and course_id = p_course) e
    cross join lateral (
      select min(created_at) filter (where passed) as passed_at,
             -- The best sitting, pass or not.
             max(round(100.0 * score / total))::integer as percent
        from academy_quiz_attempts
       where user_id = h.user_id and course_id = p_course and assessment_id = 'final') f
    left join academy_completions done on done.user_id = h.user_id and done.course_id = p_course
    left join academy_certificates c on c.user_id = h.user_id and c.course_id = p_course
   where h.share_progress is true
     and (l.done > 0 or a.first_at is not null or e.first_at is not null or c.id is not null)
     and (p_sub is null or h.sub = p_sub)
     and (p_since is null or h.progress_updated_at >= p_since)
     and (p_after_at is null or (h.progress_updated_at, h.sub) > (p_after_at, p_after_sub))
   order by h.progress_updated_at, h.sub
   limit p_limit
$fn$;

revoke all on function hub_progress(text, text, timestamptz, timestamptz, text, integer) from public, anon, authenticated;
grant execute on function hub_progress(text, text, timestamptz, timestamptz, text, integer) to service_role;
revoke all on function academy_issue_certificate(uuid, text) from public, anon, authenticated;
revoke all on function academy_record_completion(uuid, text) from public, anon, authenticated;
