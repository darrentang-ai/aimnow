-- =============================================================================
-- AIM Now Academy — quiz marking in the database.
--
-- Run AFTER academy.sql, in this order:
--   1. this file
--   2. quiz-answers.sql   (the answer key; kept out of git, see .gitignore)
--   3. deploy the app
--   4. quiz-lockdown.sql  (stops attempts being written any other way)
--
-- Re-runnable.
-- =============================================================================

-- One row per quiz: the bar, and how much is told back after marking.
create table if not exists academy_assessments (
  course_id        text not null,
  -- A module's slug, or 'final'.
  assessment_id    text not null,
  pass_mark        integer not null check (pass_mark between 1 and 100),
  -- True returns the correct option and the explanation with the result. False
  -- returns only right or wrong, so a retake cannot simply copy the key.
  reveal           boolean not null,
  -- Lessons that must be complete before this can be sat. Used by the final.
  lessons_required integer not null default 0,
  primary key (course_id, assessment_id)
);

create table if not exists academy_answer_key (
  course_id     text not null,
  assessment_id text not null,
  question_id   text not null,
  -- Index into the question's options as authored in src/academy/content.
  answer        integer not null check (answer >= 0),
  why           text not null,
  primary key (course_id, assessment_id, question_id),
  foreign key (course_id, assessment_id) references academy_assessments on delete cascade
);

-- Row-level security with no policies, and no grants: only the function below,
-- which runs as its owner, can read either table.
alter table academy_assessments enable row level security;
alter table academy_answer_key  enable row level security;
revoke all on academy_assessments from anon, authenticated;
revoke all on academy_answer_key  from anon, authenticated;

-- Marks a submitted quiz and records the attempt. The caller sends only their
-- choices, as { "question-id": option-index }; score, total and pass mark all
-- come from the tables above.
create or replace function academy_submit_quiz(p_course_id text, p_assessment_id text, p_answers jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_user     uuid := auth.uid();
  v_quiz     academy_assessments;
  v_total    integer;
  v_answered integer;
  v_score    integer;
  v_kept     jsonb;
  v_feedback jsonb;
  v_attempt  academy_quiz_attempts;
begin
  if v_user is null then
    raise exception 'Sign in first';
  end if;

  select * into v_quiz from academy_assessments
   where course_id = p_course_id and assessment_id = p_assessment_id;
  if not found then
    raise exception 'This quiz has no answer key yet';
  end if;

  if p_assessment_id = 'final' then
    if (select count(*) from academy_lesson_progress
         where user_id = v_user and course_id = p_course_id) < v_quiz.lessons_required
       or exists (
         select 1 from academy_assessments m
          where m.course_id = p_course_id and m.assessment_id <> 'final'
            and not exists (
              select 1 from academy_quiz_attempts a
               where a.user_id = v_user and a.course_id = p_course_id
                 and a.assessment_id = m.assessment_id and a.passed))
    then
      raise exception 'Finish every module before the final assessment';
    end if;
  end if;

  -- Compared as text so that a malformed value is simply wrong, not an error.
  select count(*),
         count(*) filter (where p_answers ? k.question_id),
         count(*) filter (where p_answers ->> k.question_id = k.answer::text),
         coalesce(jsonb_object_agg(k.question_id, p_answers -> k.question_id)
                    filter (where p_answers ? k.question_id), '{}'::jsonb),
         jsonb_object_agg(
           k.question_id,
           jsonb_build_object('correct', coalesce(p_answers ->> k.question_id = k.answer::text, false))
             || case when v_quiz.reveal
                     then jsonb_build_object('answer', k.answer, 'why', k.why)
                     else '{}'::jsonb end)
    into v_total, v_answered, v_score, v_kept, v_feedback
    from academy_answer_key k
   where k.course_id = p_course_id and k.assessment_id = p_assessment_id;

  if v_total = 0 then
    raise exception 'This quiz has no answer key yet';
  end if;
  if v_answered < v_total then
    raise exception 'Answer every question before submitting';
  end if;

  -- passed is set by the academy_set_passed() trigger.
  insert into academy_quiz_attempts (user_id, course_id, assessment_id, score, total, pass_mark, answers)
  values (v_user, p_course_id, p_assessment_id, v_score, v_total, v_quiz.pass_mark, v_kept)
  returning * into v_attempt;

  return jsonb_build_object('attempt', to_jsonb(v_attempt), 'feedback', v_feedback);
end
$fn$;

revoke all on function academy_submit_quiz(text, text, jsonb) from public, anon;
grant execute on function academy_submit_quiz(text, text, jsonb) to authenticated;
