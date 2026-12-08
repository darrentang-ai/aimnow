-- =============================================================================
-- The "learner" account type: someone here for the course, who is neither a
-- business nor an AI Manager.
--
-- Run after schema.sql and country.sql. Re-runnable. Then re-run broadcast.sql
-- so a broadcast can be sent to learners. Re-running country.sql afterwards
-- would put the old sign-up trigger back, so run this again if you do.
--
-- Roles are compared as text below: Postgres will not let a value added to an
-- enum be used as that enum in the same run.
-- =============================================================================

alter type user_role add value if not exists 'learner';

alter table profiles drop constraint if exists profiles_signup_as_check;
alter table profiles
  add constraint profiles_signup_as_check check (signup_as in ('business', 'manager', 'learner'));

-- Sign-up. As in country.sql, with the learner choice added.
create or replace function handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_choice text := new.raw_user_meta_data->>'signup_as';
  v_signup text := case when v_choice in ('manager', 'learner') then v_choice else 'business' end;
  v_country text := upper(nullif(btrim(new.raw_user_meta_data->>'country'), ''));
begin
  insert into profiles (id, full_name, company, signup_as, role)
  values (
    new.id,
    nullif(new.raw_user_meta_data->>'full_name', ''),
    nullif(new.raw_user_meta_data->>'company', ''),
    v_signup,
    (case v_signup when 'manager' then 'applicant' else v_signup end)::user_role
  );
  if v_country ~ '^[A-Z]{2}$' then
    insert into profile_private (user_id, country) values (new.id, v_country);
  end if;
  return new;
end
$$;

-- As in schema.sql, plus: a learner may become a business or apply as a
-- manager. Nobody can make themselves a learner or a manager.
create or replace function guard_role_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.role is distinct from old.role
     and auth.uid() is not null
     and not is_admin()
     and not (new.id = auth.uid() and (
           (old.role::text = 'business' and new.role::text = 'applicant')
        or (old.role::text = 'learner' and new.role::text in ('business', 'applicant'))))
  then
    raise exception 'Only an admin can change a role';
  end if;
  return new;
end
$$;

-- Learners do not post projects. They switch to a business account first.
drop policy if exists projects_insert_own on projects;
create policy projects_insert_own on projects
  for insert to authenticated
  with check (
    owner_id = auth.uid()
    and not exists (select 1 from profiles p where p.id = auth.uid() and p.role::text = 'learner')
  );
