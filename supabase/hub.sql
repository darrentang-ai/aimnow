-- =============================================================================
-- Sign-in from the DICT Digital Workforce Hub (OpenID Connect).
--
-- Run after schema.sql. Re-runnable. Used by the hub-sso Edge Function in
-- supabase/functions/hub-sso.
--
-- An account is tied to a Hub learner by their permanent Hub ID ("sub") and
-- never by email: a matching email only prompts the learner to sign in and
-- link the two themselves.
-- =============================================================================

create table if not exists hub_identities (
  sub            text primary key,
  user_id        uuid not null unique references profiles(id) on delete cascade,
  linked_at      timestamptz not null default now(),
  -- Null until they have been asked. Only true may ever be sent to the Hub.
  share_progress boolean,
  -- When that answer last changed, as the record of consent.
  share_set_at   timestamptz
);

-- A sign-in in flight: made when the browser leaves for the Hub, used once when
-- it comes back.
create table if not exists hub_sign_ins (
  state        text primary key,
  verifier     text not null,
  nonce        text not null,
  -- Hash of a secret only the starting browser holds.
  browser_hash text not null,
  redirect_uri text not null,
  return_to    text not null,
  -- Set when a signed-in member is linking their account.
  link_user_id uuid references profiles(id) on delete cascade,
  created_at   timestamptz not null default now()
);

-- A Hub learner whose email matched an existing account, waiting for them to
-- sign in to that account.
create table if not exists hub_pending_links (
  token_hash text primary key,
  sub        text not null,
  email      text not null,
  created_at timestamptz not null default now()
);

-- Server only: row-level security with no policies, and no grants to browsers.
alter table hub_identities    enable row level security;
alter table hub_sign_ins      enable row level security;
alter table hub_pending_links enable row level security;
revoke all on hub_identities, hub_sign_ins, hub_pending_links from anon, authenticated;
grant select, insert, update, delete on hub_identities, hub_sign_ins, hub_pending_links to service_role;
-- Linking reads the member's role, to refuse admins. A new Supabase project does
-- not necessarily give the server role this by default.
grant select on profiles to service_role;

-- The admin API cannot look an account up by address.
create or replace function hub_user_id_by_email(p_email text)
returns uuid
language sql
security definer
stable
set search_path = public
as $$
  select id from auth.users where lower(email) = lower(p_email) limit 1
$$;
revoke all on function hub_user_id_by_email(text) from public, anon, authenticated;
grant execute on function hub_user_id_by_email(text) to service_role;

-- What the signed-in member may know and change about their own link.
create or replace function hub_my_link()
returns jsonb
language sql
security definer
stable
set search_path = public
as $$
  select coalesce(
    (select jsonb_build_object('linked', true, 'share_progress', share_progress)
       from hub_identities where user_id = auth.uid()),
    jsonb_build_object('linked', false))
$$;

create or replace function hub_set_sharing(p_share boolean)
returns void
language sql
security definer
set search_path = public
as $$
  update hub_identities set share_progress = p_share, share_set_at = now()
   where user_id = auth.uid()
$$;

revoke all on function hub_my_link() from public, anon;
revoke all on function hub_set_sharing(boolean) from public, anon;
grant execute on function hub_my_link() to authenticated;
grant execute on function hub_set_sharing(boolean) to authenticated;
