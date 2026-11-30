-- Where members came from, for partner reporting (the DICT Digital Workforce
-- Hub links to aimnow.io/academy?ref=dict-hub).
--
-- Re-runnable. Run it in the Supabase SQL editor after schema.sql; the admin
-- Academy tab reads it and shows a funnel per source.
--
-- The browser keeps the ?ref= tag from the landing page and calls
-- record_referral() once someone is signed in. First touch wins: the first
-- source recorded for an account is kept and later ones are ignored, so a
-- member who arrived from the Hub is not re-attributed by a later visit from
-- somewhere else.
--
-- What this is and is not: a tag in a link the browser sends. It is good
-- enough to report on and it is not proof, since anyone can type ?ref=dict-hub
-- into the address bar. Nothing here is shown to learners, and only admins can
-- read it.

create table if not exists referral_sources (
  user_id     uuid primary key references profiles(id) on delete cascade,
  source      text not null check (source ~ '^[a-z0-9-]{1,40}$'),
  recorded_at timestamptz not null default now()
);

alter table referral_sources enable row level security;

drop policy if exists referral_sources_select on referral_sources;
create policy referral_sources_select on referral_sources
  for select using (is_admin());

-- No insert or update policy on purpose: the only way in is the function
-- below, which fixes who the row is for and refuses a second one.
create or replace function record_referral(p_source text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_source text := lower(btrim(coalesce(p_source, '')));
begin
  if auth.uid() is null then
    raise exception 'Sign in first';
  end if;

  -- A tag that does not look like one is dropped quietly rather than raised:
  -- this is called from every sign-in, and a mangled link must never break it.
  if v_source !~ '^[a-z0-9-]{1,40}$' then
    return;
  end if;

  insert into referral_sources (user_id, source)
  values (auth.uid(), v_source)
  on conflict (user_id) do nothing;
end
$$;

revoke execute on function record_referral(text) from anon;
grant execute on function record_referral(text) to authenticated;
grant select on referral_sources to authenticated;
